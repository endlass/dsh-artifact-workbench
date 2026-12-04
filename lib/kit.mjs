import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { RESOURCES, configuredPath } from './util.mjs';

/**
 * Where the LibreOffice Kit comes from.
 *
 * The Kit ships inside the DSH desktop app and the plugin follows that version:
 * one engine on disk, no version skew, and DSH upgrades carry engine fixes.
 * A configured path wins, and a locally installed `@deepseek-ai/libreoffice-kit`
 * (the plugin does not declare one) is only a last resort for hosts without the
 * DSH copy.
 *
 *  1. `kit` config / ARTIFACT_WORKBENCH_KIT — package directory or lib/index.js
 *  2. `$DSH_RESOURCES/app.asar.unpacked/dsh/node_modules/@deepseek-ai/libreoffice-kit`
 *  3. a locally installed `@deepseek-ai/libreoffice-kit` (Node resolution)
 */

const require = createRequire(import.meta.url);
const PACKAGE_NAME = '@deepseek-ai/libreoffice-kit';

/** Normalize a configured value (package dir or entry file) to the entry path. */
function asKitEntry(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.endsWith('index.js') ? trimmed : join(trimmed, 'lib', 'index.js');
}

function packageEntry() {
  try {
    return require.resolve(PACKAGE_NAME);
  } catch {
    return null;
  }
}

function dshEntry() {
  return join(
    RESOURCES,
    'app.asar.unpacked',
    'dsh',
    'node_modules',
    '@deepseek-ai',
    'libreoffice-kit',
    'lib',
    'index.js',
  );
}

/** Candidate Kit entries in priority order. */
export function kitCandidates() {
  const configured = asKitEntry(configuredPath('kit', 'ARTIFACT_WORKBENCH_KIT'));
  return [
    configured ? { source: 'config', index: configured } : null,
    { source: 'dsh', index: dshEntry() },
    { source: 'package', index: packageEntry() },
  ].filter((candidate) => candidate && candidate.index);
}

/** Version of the package that owns `index` (`lib/index.js`), when readable. */
export function kitVersion(index) {
  try {
    const manifest = JSON.parse(readFileSync(join(dirname(dirname(index)), 'package.json'), 'utf8'));
    return typeof manifest.version === 'string' ? manifest.version : null;
  } catch {
    return null;
  }
}

/** First candidate that exists on disk, as `{source, index, version}`. */
export function resolveKitFrom(candidates) {
  for (const candidate of candidates) {
    if (!candidate || typeof candidate.index !== 'string') continue;
    if (!existsSync(candidate.index)) continue;
    return { ...candidate, version: kitVersion(candidate.index) };
  }
  return null;
}

let cached;

/** Resolved Kit for this process, or null when none is installed. */
export function resolveKit() {
  if (cached === undefined) cached = resolveKitFrom(kitCandidates());
  return cached;
}

/** Test hook: forget the memoized resolution. */
export function resetKitCache() {
  cached = undefined;
}

/** Actionable message for a host without a usable Kit. */
export function kitMissingMessage() {
  return (
    'LibreOffice Kit not found: the copy shipped with the DSH desktop app was not ' +
    `found, no ${PACKAGE_NAME} is installed locally, and no path is configured. ` +
    'Run the plugin inside the DSH desktop app, or set ARTIFACT_WORKBENCH_KIT ' +
    '(config "kit") to the package directory.'
  );
}

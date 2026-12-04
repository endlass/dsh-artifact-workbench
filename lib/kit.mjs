import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { RESOURCES, configuredPath } from './util.mjs';

/**
 * Where the LibreOffice Kit comes from.
 *
 * The plugin declares `@deepseek-ai/libreoffice-kit` as a dependency, so a
 * normal install carries its own copy and keeps working when DSH moves, is
 * downgraded, or is not a desktop build. The copy inside the DSH desktop app is
 * still accepted (dev `link:` installs, older DSH versions) and an explicit
 * path always wins.
 *
 *  1. `kit` config / ARTIFACT_WORKBENCH_KIT — package directory or lib/index.js
 *  2. the plugin's own npm dependency (Node resolution from this file)
 *  3. `$DSH_RESOURCES/app.asar.unpacked/dsh/node_modules/@deepseek-ai/libreoffice-kit`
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
    { source: 'package', index: packageEntry() },
    { source: 'dsh', index: dshEntry() },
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
    `LibreOffice Kit not found (looked for the bundled dependency ${PACKAGE_NAME}, ` +
    `the DSH desktop copy and any configured path). Install the dependency or set ` +
    'ARTIFACT_WORKBENCH_KIT (config "kit") to the package directory.'
  );
}

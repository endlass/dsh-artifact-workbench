/**
 * LibreOffice Kit resolution (dependency-free, runs in CI):
 *   node test/kit-resolution.mjs
 * Covers the priority order (config → plugin dependency → DSH copy), the
 * package-version readout and the "nothing installed" path.
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  kitCandidates,
  kitMissingMessage,
  kitVersion,
  resetKitCache,
  resolveKit,
  resolveKitFrom,
} from '../lib/kit.mjs';

const work = await mkdtemp(join(tmpdir(), 'artifact-wb-kit-'));

/** Minimal package layout the resolver accepts: lib/index.js + package.json. */
async function fakeKit(root, version) {
  await mkdir(join(root, 'lib'), { recursive: true });
  await writeFile(join(root, 'lib', 'index.js'), 'export const ENGINE_VERSION = "test";\n', 'utf8');
  await writeFile(
    join(root, 'package.json'),
    `${JSON.stringify({ name: '@deepseek-ai/libreoffice-kit', version }, null, 2)}\n`,
    'utf8',
  );
  return join(root, 'lib', 'index.js');
}

try {
  const entry = await fakeKit(join(work, 'pkg'), '9.9.9');

  // Missing entries are skipped, the first existing one wins.
  const resolved = resolveKitFrom([
    { source: 'config', index: join(work, 'nope', 'lib', 'index.js') },
    { source: 'package', index: entry },
    { source: 'dsh', index: entry },
  ]);
  assert.equal(resolved.source, 'package');
  assert.equal(resolved.index, entry);
  assert.equal(resolved.version, '9.9.9');
  assert.equal(kitVersion(entry), '9.9.9');
  console.log('[ok] candidates resolve in order, version read from package.json');

  assert.equal(resolveKitFrom([]), null);
  assert.equal(resolveKitFrom([{ source: 'package', index: join(work, 'gone.js') }]), null);
  assert.match(kitMissingMessage(), /ARTIFACT_WORKBENCH_KIT/);
  console.log('[ok] nothing installed resolves to null with an actionable message');

  // Explicit config wins; a directory and a lib/index.js path both work.
  process.env.ARTIFACT_WORKBENCH_KIT = join(work, 'pkg');
  resetKitCache();
  const candidates = kitCandidates();
  assert.equal(candidates[0].source, 'config');
  assert.equal(candidates[0].index, entry);
  const fromEnv = resolveKit();
  assert.equal(fromEnv.source, 'config');
  assert.equal(fromEnv.version, '9.9.9');
  process.env.ARTIFACT_WORKBENCH_KIT = entry;
  resetKitCache();
  assert.equal(resolveKit().index, entry);
  console.log('[ok] ARTIFACT_WORKBENCH_KIT accepts a package directory or the entry file');

  delete process.env.ARTIFACT_WORKBENCH_KIT;
  resetKitCache();

  // With no override the Kit ships with DSH and the plugin follows that version;
  // a locally installed package is only the last resort. Nothing installed
  // resolves to null (reported by /health).
  const fallbackCandidates = kitCandidates();
  assert.ok(fallbackCandidates.every((candidate) => ['config', 'package', 'dsh'].includes(candidate.source)));
  const sources = fallbackCandidates.map((candidate) => candidate.source);
  if (sources.includes('package')) {
    assert.ok(sources.indexOf('dsh') < sources.indexOf('package'), 'the DSH copy must win over a local package');
  }
  const auto = resolveKit();
  assert.ok(auto === null || ['package', 'dsh'].includes(auto.source));
  console.log(
    '[ok] auto resolution:',
    auto ? `${auto.source} ${auto.version || '(unknown version)'}` : 'none installed',
  );

  console.log('ALL KIT RESOLUTION TESTS PASSED');
} finally {
  await rm(work, { recursive: true, force: true });
}

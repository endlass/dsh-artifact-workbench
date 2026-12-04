/**
 * Bundled font supply smoke test (dependency-free, runs in CI):
 *   node test/fonts.mjs
 * Covers: font files present and parseable, fingerprint stability, directory
 * assembly for every platform, and the render-cache manifest contract.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import {
  BUNDLED_FILES,
  FONTS_DIR,
  fontFingerprint,
  fontStatus,
  officeFontDirectories,
  resolveFontDirectories,
  systemFontDirectories,
} from '../lib/fonts.mjs';
import { RENDER_MANIFEST_VERSION, cacheEntryValid } from '../lib/render.mjs';

/** Read the family name (name ID 1) out of an SFNT font file. */
function fontFamily(path) {
  const bytes = readFileSync(path);
  assert.equal(bytes.readUInt32BE(0), 0x00010000, `${path}: not an SFNT font`);
  const tableCount = bytes.readUInt16BE(4);
  let nameOffset = -1;
  for (let index = 0; index < tableCount; index += 1) {
    const entry = 12 + index * 16;
    if (bytes.toString('ascii', entry, entry + 4) === 'name') {
      nameOffset = bytes.readUInt32BE(entry + 8);
      break;
    }
  }
  assert.ok(nameOffset >= 0, `${path}: missing name table`);
  const recordCount = bytes.readUInt16BE(nameOffset + 2);
  const strings = nameOffset + bytes.readUInt16BE(nameOffset + 4);
  for (let index = 0; index < recordCount; index += 1) {
    const record = nameOffset + 6 + index * 12;
    const platform = bytes.readUInt16BE(record);
    if (bytes.readUInt16BE(record + 6) !== 1) continue;
    const length = bytes.readUInt16BE(record + 8);
    const offset = bytes.readUInt16BE(record + 10);
    const raw = bytes.subarray(strings + offset, strings + offset + length);
    if (platform === 3) return Buffer.from(raw).swap16().toString('utf16le');
    if (platform === 1) return raw.toString('latin1');
  }
  return '';
}

const status = fontStatus();
assert.equal(status.missing.length, 0, `bundled font files missing: ${status.missing.join(', ')}`);
assert.deepEqual(status.families, ['Carlito', 'Caladea']);
assert.equal(status.files.length, BUNDLED_FILES.length);

const families = new Set(BUNDLED_FILES.map((name) => fontFamily(join(FONTS_DIR, name))));
assert.deepEqual([...families].sort(), ['Caladea', 'Carlito']);
console.log('[ok] bundled fonts:', status.files.length, 'files,', [...families].join(' + '));

const fingerprint = fontFingerprint();
assert.match(fingerprint, /^[0-9a-f]{64}$/);
assert.equal(fontFingerprint(), fingerprint, 'font fingerprint must be stable');
console.log('[ok] font fingerprint', fingerprint.slice(0, 12));

// Directory assembly: bundled fonts must come first so an older system copy
// cannot win, and every entry has to exist.
const dirs = resolveFontDirectories();
assert.equal(dirs[0], FONTS_DIR);
assert.equal(new Set(dirs).size, dirs.length, 'duplicate font directories');
for (const dir of dirs) assert.ok(dir.length > 0);

// The Kit replaces its whole default list when `fontDirectories` is passed, so
// the platform defaults this module reproduces have to stay explicit.
assert.deepEqual(
  systemFontDirectories('win32', 'C:\\Users\\someone', {
    SystemRoot: 'C:\\Windows',
    LOCALAPPDATA: 'C:\\Users\\someone\\AppData\\Local',
  }),
  ['C:\\Windows\\Fonts', 'C:\\Users\\someone\\AppData\\Local\\Microsoft\\Windows\\Fonts'],
);
const macDirs = systemFontDirectories('darwin', '/Users/someone', {});
assert.deepEqual(macDirs.slice(0, 3), ['/System/Library/Fonts', '/Library/Fonts', '/Users/someone/Library/Fonts']);
const linuxDirs = systemFontDirectories('linux', '/home/someone', { XDG_DATA_DIRS: '/usr/local/share:/usr/share' });
for (const expected of ['/usr/local/share/fonts', '/usr/share/fonts', '/home/someone/.fonts', '/home/someone/.local/share/fonts']) {
  assert.ok(linuxDirs.includes(expected), `linux font directories missing ${expected}`);
}
assert.ok(
  officeFontDirectories('darwin', '/Users/someone', {}).some((dir) => dir.includes('DFonts')),
  'macOS Office fonts must be discovered',
);
assert.ok(
  officeFontDirectories('win32', 'C:\\Users\\someone', {
    ProgramFiles: 'C:\\Program Files',
    LOCALAPPDATA: 'C:\\Users\\someone\\AppData\\Local',
  }).some((dir) => dir.endsWith('Fonts\\private')),
  'Windows Office private fonts must be discovered',
);
console.log('[ok] font directories:', dirs.length, 'entries, bundled first');

// Caller-configured directories (config.json `fonts` or the env var) are added
// right after the bundled set and deduplicated.
const extra = await mkdtemp(join(tmpdir(), 'artifact-wb-fonts-'));
process.env.ARTIFACT_WORKBENCH_FONTS = extra;
try {
  const withExtra = resolveFontDirectories();
  assert.equal(withExtra[1], extra, 'configured font directory must follow the bundled one');
  process.env.ARTIFACT_WORKBENCH_FONTS = `${extra}${delimiter}${extra}`;
  assert.equal(
    resolveFontDirectories().filter((dir) => dir === extra).length,
    1,
    'duplicate configured directories must collapse',
  );
} finally {
  delete process.env.ARTIFACT_WORKBENCH_FONTS;
  await rm(extra, { recursive: true, force: true });
}
console.log('[ok] configured font directories');

// Render cache contract: a manifest from another font/engine configuration must
// be treated as a miss, otherwise bundled fonts would never take effect.
const manifest = { images: [{ page: 1 }], version: RENDER_MANIFEST_VERSION, renderKey: 'a'.repeat(64) };
assert.equal(cacheEntryValid(manifest, 'a'.repeat(64)), true);
assert.equal(cacheEntryValid(manifest, 'b'.repeat(64)), false, 'stale renderKey must miss');
assert.equal(cacheEntryValid({ images: [], renderKey: 'a'.repeat(64) }, 'a'.repeat(64)), false, 'legacy manifest must miss');
assert.equal(cacheEntryValid({ ...manifest, images: undefined }, 'a'.repeat(64)), false);
assert.equal(cacheEntryValid(null, 'a'.repeat(64)), false);
console.log('[ok] render cache manifest versioning');

console.log('ALL FONT TESTS PASSED');

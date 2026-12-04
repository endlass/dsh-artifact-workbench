/**
 * Bundled fonts against the real LibreOffice Kit:
 *   node test/fonts-kit.mjs
 * Needs the LibreOffice Kit (plugin dependency or the DSH desktop copy).
 * Renders one fixture page with the same `fontDirectories` the plugin passes and
 * reports the Kit's `missingFonts`, so a broken font list cannot pass silently.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { fontStatus, resolveFontDirectories } from '../lib/fonts.mjs';
import { kitMissingMessage, resolveKit } from '../lib/kit.mjs';

const kitEntry = resolveKit();
if (!kitEntry) {
  console.log(`[skip] ${kitMissingMessage()}`);
  process.exit(0);
}

const status = fontStatus();
assert.equal(status.missing.length, 0, `bundled font files missing: ${status.missing.join(', ')}`);

const deck = fileURLToPath(new URL('./fixtures/deck-v1.pptx', import.meta.url));
const work = await mkdtemp(join(tmpdir(), 'artifact-wb-fonts-'));
const kit = await import(pathToFileURL(kitEntry.index).href);
const converter = await kit.createConverter({
  timeoutMs: 180_000,
  fontDirectories: resolveFontDirectories(),
});

try {
  const outputDir = join(work, 'pages');
  const manifest = await converter.renderImages({ inputPath: deck, outputDir, pages: [1], dpi: 96 });
  assert.ok(Array.isArray(manifest.images) && manifest.images.length === 1, 'one page expected');
  assert.ok(Array.isArray(manifest.missingFonts), 'missingFonts must be an array');
  const files = await readdir(outputDir);
  assert.ok(files.some((name) => /\.png$/.test(name)), 'no PNG written');
  console.log(
    '[ok] rendered with bundled fonts; missingFonts =',
    manifest.missingFonts.length ? manifest.missingFonts.join(', ') : '(none)',
  );
  console.log('[ok] font directories:', resolveFontDirectories().length, '(bundled first)');
  console.log('ALL FONT KIT TESTS PASSED');
} finally {
  await converter.dispose?.();
  await rm(work, { recursive: true, force: true });
}

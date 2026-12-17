/**
 * Phase 1A — projection listStart fix, CSS source-integrity gate, H5 version guard.
 * Pure Node; the fixture was captured from 7fe34f0 before the listStart fix.
 */
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const projection = await import('../src/client/markdown/projection.js');
const { sourceDigest, sourceFileList, buildClient } = await import('../scripts/build-client.mjs');

let passed = 0;
const ok = (name) => { passed += 1; console.log(`[ok] ${name}`); };

// -- listStart: missing values fall back to 1, explicit zero/three survive.
for (const value of [null, undefined, '']) {
  assert.equal(projection.listStart({ attrGet: () => value }), 1, `missing start ${String(value)} -> 1`);
}
for (const [value, expected] of [['0', 0], [0, 0], ['1', 1], [1, 1], ['3', 3], [3, 3], ['x', 1]]) {
  assert.equal(projection.listStart({ attrGet: () => value }), expected);
}
const parsed = await projection.projectMarkdown(Buffer.from('1. 一\n2. 二\n\n   续段\n\n3. 三\n\n- 外层\n  1. 内甲\n  2. 内乙\n\n0. 零\n1. 一\n'));
assert.equal(parsed.ok, true);
const hints = parsed.projection.layoutHints;
assert.deepEqual(hints.b0.list, { depth: 1, ordered: true, index: 1, continuation: false });
assert.equal(hints.b1.list.index, 2);
assert.equal(hints.b2.list.continuation, true);
assert.equal(hints.b2.list.index, 2, 'continuation keeps its authoring ordinal');
assert.equal(hints.b3.list.index, 3);
assert.equal(hints.b4.list.depth, 1);
assert.equal(hints.b4.list.index, 1);
assert.equal(hints.b5.list.depth, 2);
assert.equal(hints.b5.list.index, 1, 'nested default list starts at 1');
assert.equal(hints.b6.list.index, 2);
assert.equal(hints.b7.list.index, 0, 'explicit zero preserved');
assert.equal(hints.b8.list.index, 1);
ok('1A-1 listStart：null/undefined/空串回退 1；显式 0/3 保留；默认、嵌套与续段索引正确');

// -- Golden fixture captured before the fix: T, boundaries, projection hash, old anchor unchanged.
{
  const fixture = JSON.parse(readFileSync(join(root, 'test/fixtures/phase-1-liststart-before.json'), 'utf8'));
  const after = await projection.projectMarkdown(Buffer.from(fixture.input));
  assert.equal(after.ok, true);
  assert.equal(after.projection.T, fixture.T);
  assert.deepEqual(after.projection.boundaries, fixture.boundaries);
  assert.equal(after.projection.projectionSha256, fixture.projectionSha256);
  const validation = await projection.validateOrigin(after.projection, fixture.origin, { docId: 'golden-liststart' });
  assert.equal(validation.ok, true, 'old origin must validate with identical segments');
  assert.equal((await projection.createOrigin(after.projection, {
    docId: 'golden-liststart', workspaceRelPath: 'liststart.md',
    start: fixture.origin.start, end: fixture.origin.end,
  })).exactSha256, fixture.origin.exactSha256);
  ok('1A-1 golden：同一输入修复前后 T / boundaries / projectionSha256 / 旧锚点完全不变');
}

// -- CSS is a source dependency: bundle graph, digest, and stale check all observe style-only edits.
{
  assert.ok(sourceFileList().includes('src/client/markdown/styles.css'), 'styles.css is in sourceDigest file list');
  const first = await buildClient({ write: false });
  assert.ok(first.text.includes(`source-sha256:${sourceDigest()}`), 'banner carries the CSS-inclusive digest');
  assert.ok(first.metafile.inputs['src/client/markdown/styles.css'], 'esbuild metafile includes styles.css');
  assert.ok(first.text.includes('.md-ctx-menu'), 'text loader embeds CSS in client.js');

  const temp = mkdtempSync(join(tmpdir(), 'wb-phase1a-digest-'));
  try {
    cpSync(join(root, 'src/client'), join(temp, 'src/client'), { recursive: true });
    cpSync(join(root, 'package.json'), join(temp, 'package.json'));
    symlinkSync(join(root, 'node_modules'), join(temp, 'node_modules'), 'dir');
    const before = await buildClient({ root: temp, write: false });
    const digestBefore = sourceDigest(temp);
    appendFileSync(join(temp, 'src/client/markdown/styles.css'), '\n/* sourceDigest css-only probe */\n');
    const after = await buildClient({ root: temp, write: false });
    assert.notEqual(sourceDigest(temp), digestBefore, 'style-only edit changes sourceDigest');
    assert.notEqual(after.text, before.text, 'style-only edit changes build --check output');
    assert.ok(after.text.includes('sourceDigest css-only probe'), 'changed CSS is loaded as text');
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  ok('1A-2 CSS：.css 纳入 sourceDigest 与 esbuild text loader；仅改样式会使 build:client:check 过期');
}

console.log(`ALL PHASE 1A UNIT TESTS PASSED (${passed} checks)`);

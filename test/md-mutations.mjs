/**
 * Gate 1a-3/G1.3 mutation matrix: after any byte revision change the old
 * origin fingerprint stays byte-identical, location becomes pending and the
 * sidecar is not written by reads.  No automatic rebind is attempted.
 * node test/md-mutations.mjs
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const work = await mkdtemp(join(tmpdir(), 'wb-md-mutations-'));
process.env.ARTIFACT_WORKBENCH_STORAGE = join(work, 'storage');
const { loadMarkdownDocument, mutateMarkdownAnnotations, getMarkdownAnnotations, readMarkdownSidecar, withMarkdownLock } =
  await import('../lib/markdown/store.mjs');

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
let passed = 0;

try {
  const base = '# 标题\n\n第一段 **粗体** 与 [链接](https://example.test) 以及 `代码`。\n\n## 小节\n\n- 列表 A\n- 列表 B\n\n| 甲乙 | 丙丁 |\n| --- | --- |\n| 戊己 | 庚辛 |\n';
  const file = join(work, 'doc.md');
  await writeFile(file, base, 'utf8');
  let loaded = await loadMarkdownDocument(file, { writeAllowed: true, workspaceRelPath: 'doc.md' });
  const T = loaded.document.projection.T;
  const start = T.indexOf('第一段');
  const created = await mutateMarkdownAnnotations(loaded.document, {
    op: 'create', opId: 'op-base', baseRevisionSha256: loaded.document.revisionSha256,
    baseGeneration: 0, start, end: start + 3, body: '改版矩阵基准批注',
  });
  assert.equal(created.generation, 1);
  const originJson = JSON.stringify(created.annotation.origin);
  const sidecarPath = `${file}.workbench/annotations.json`;
  const sidecarBefore = sha(await readFile(sidecarPath));

  const cases = [
    ['prepend text before offset', (text) => `前言更改了偏移。\n\n${text}`],
    ['format-only change (same T, new bytes)', (text) => text.replace('**粗体**', '_粗体_')],
    ['same-name heading inserted', (text) => text.replace('## 小节', '## 小节\n\n## 标题')],
    ['paragraph copied', (text) => `${text}\n\n第一段 **粗体** 与 [链接](https://example.test) 以及 \`代码\`。\n`],
    ['delete original and keep copy', (text) => text.replace('第一段 **粗体** 与 [链接](https://example.test) 以及 `代码`。\n\n', '') + '\n\n第一段 **粗体** 与 [链接](https://example.test) 以及 `代码`。\n'],
    ['split paragraph / merge cells', (text) => text.replace('第一段 **粗体** 与 [链接](https://example.test) 以及 `代码`。', '第一段 **粗体**。\n\n与 [链接](https://example.test) 以及 `代码`。').replace('| 戊己 | 庚辛 |', '| 戊己 | 庚辛 |\n| 庚辛 | 戊己 |')],
    ['table cell reorder', (text) => text.replace('| 戊己 | 庚辛 |', '| 庚辛 | 戊己 |')],
  ];

  for (const [name, mutate] of cases) {
    const modified = mutate(base);
    assert.notEqual(modified, base, `${name}: mutation should change bytes`);
    await writeFile(file, modified, 'utf8');
    loaded = await loadMarkdownDocument(file, { writeAllowed: true, workspaceRelPath: 'doc.md' });
    assert.equal(loaded.ok, true, `${name}: projection should still succeed`);
    const view = await getMarkdownAnnotations(loaded.document);
    assert.equal(view.annotations.length, 1, `${name}: annotation must survive`);
    assert.equal(view.annotations[0].location.state, 'pending', `${name}: must be pending`);
    assert.equal(JSON.stringify(view.annotations[0].origin), originJson, `${name}: origin must be unchanged`);
    assert.equal(sha(await readFile(sidecarPath)), sidecarBefore, `${name}: read must not rewrite sidecar`);
    passed += 1;
    console.log(`[ok] ${name}: pending, origin unchanged, no auto-rebind/write`);
  }

  // Projection-version mismatch alone must also be pending (no rebinding).
  loaded = await loadMarkdownDocument(file, { writeAllowed: true, workspaceRelPath: 'doc.md' });
  const fakeDocument = { ...loaded.document, projectionVersion: 'md-T-v2' };
  const staleProjection = await getMarkdownAnnotations(fakeDocument);
  assert.equal(staleProjection.annotations[0].location.state, 'pending');
  assert.equal(JSON.stringify(staleProjection.annotations[0].origin), originJson);
  assert.equal(sha(await readFile(sidecarPath)), sidecarBefore);
  passed += 1;
  console.log('[ok] projection-version change alone: pending, origin unchanged, no write');

  // Atomic external replacement (write temp + rename) also becomes pending.
  const atomicFile = join(work, 'atomic.md');
  await writeFile(atomicFile, base, 'utf8');
  const atomicBase = await loadMarkdownDocument(atomicFile, { writeAllowed: true, workspaceRelPath: 'atomic.md' });
  const at = atomicBase.document.projection.T.indexOf('第一段');
  const atomicCreated = await mutateMarkdownAnnotations(atomicBase.document, {
    op: 'create', opId: 'op-atomic', baseRevisionSha256: atomicBase.document.revisionSha256,
    baseGeneration: 0, start: at, end: at + 3, body: '原子替换基准批注',
  });
  const atomicSidecar = `${atomicFile}.workbench/annotations.json`;
  const atomicBefore = sha(await readFile(atomicSidecar));
  const atomicTmp = join(work, 'atomic.tmp');
  await writeFile(atomicTmp, `${base}\n原子替换追加。\n`, 'utf8');
  await rename(atomicTmp, atomicFile);
  const atomicLoaded = await loadMarkdownDocument(atomicFile, { writeAllowed: true, workspaceRelPath: 'atomic.md' });
  const atomicView = await getMarkdownAnnotations(atomicLoaded.document);
  assert.equal(atomicView.annotations[0].location.state, 'pending');
  assert.equal(JSON.stringify(atomicView.annotations[0].origin), JSON.stringify(atomicCreated.annotation.origin));
  assert.equal(sha(await readFile(atomicSidecar)), atomicBefore);
  passed += 1;
  console.log('[ok] external atomic replace (temp + rename): pending, origin unchanged, no auto-rebind/write');

  // The persisted origin fields survive a reload as stored.
  const sidecar = JSON.parse(await readFile(sidecarPath, 'utf8'));
  assert.equal(JSON.stringify(sidecar.annotations[0].origin), originJson);
  assert.equal((await readMarkdownSidecar(loaded.document)).state, 'available');
  // Lock failure/read-error branch: a throwing task must release the queue for the next task.
  const lockKey = 'wb-md-lock-failure-' + process.pid;
  await assert.rejects(() => withMarkdownLock(lockKey, async () => { throw new Error('simulated read failure'); }), /simulated read failure/);
  assert.equal(await withMarkdownLock(lockKey, async () => 'next-task-ran'), 'next-task-ran');
  passed += 1;
  console.log('[ok] lock task rejection/read failure: next task on same key is not stuck');

  // Serial order: concurrent tasks on one canonical key execute in submission order.
  const order = [];
  const key2 = 'wb-md-order-' + process.pid;
  const first = withMarkdownLock(key2, async () => { order.push('a-start'); await new Promise((r) => setTimeout(r, 30)); order.push('a-end'); });
  const second = withMarkdownLock(key2, async () => { order.push('b'); });
  await Promise.all([first, second]);
  assert.deepEqual(order, ['a-start', 'a-end', 'b']);
  passed += 1;
  console.log('[ok] serial order: same-key tasks run a-start → a-end → b (out-of-order overwrite prevented)');
  console.log(`ALL MD MUTATION MATRIX TESTS PASSED (${passed} cases)`);
} finally {
  await rm(work, { recursive: true, force: true });
}

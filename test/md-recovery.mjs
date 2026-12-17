/**
 * Gate 1a G1.5/G1.7 crash-recovery drill: after a batch reaches prepared or
 * dispatching, a fresh read from disk (simulated process restart) must show
 * the persisted state, must not auto-send, and must not claim accepted.
 * node test/md-recovery.mjs
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const work = await mkdtemp(join(tmpdir(), 'wb-md-recovery-'));
process.env.ARTIFACT_WORKBENCH_STORAGE = join(work, 'storage');
const store = await import('../lib/markdown/store.mjs');
const { loadMarkdownDocument, mutateMarkdownAnnotations, getMarkdownAnnotations, createMarkdownBatch, recordMarkdownReceipt, readMarkdownBatch } = store;

let passed = 0;
try {
  const file = join(work, 'recovery.md');
  await writeFile(file, '# 恢复演练\n\n崩溃恢复和未核实发送不能自动重试。\n', 'utf8');
  let loaded = await loadMarkdownDocument(file, { writeAllowed: true, workspaceRelPath: 'recovery.md' });
  const T = loaded.document.projection.T;
  const start = T.indexOf('崩溃恢复');
  const ann = await mutateMarkdownAnnotations(loaded.document, {
    op: 'create', opId: 'op-rec-1', baseRevisionSha256: loaded.document.revisionSha256,
    baseGeneration: 0, start, end: start + 4, body: '恢复演练批注',
  });
  const batch = await createMarkdownBatch(loaded.document, {
    baseRevisionSha256: loaded.document.revisionSha256, baseGeneration: 1,
    annotationIds: [ann.annotation.id], generalNote: '崩溃恢复演练',
  });
  assert.equal(batch.state, 'prepared');
  let read = await readMarkdownBatch(loaded.document, batch.batchId);
  assert.equal(read.state, 'prepared');
  assert.deepEqual(read.events.map((e) => e.type), ['prepared']);
  assert.equal((await getMarkdownAnnotations(loaded.document)).annotations[0].businessStatus, 'draft');
  passed += 1;
  console.log('[ok] simulated crash after pre-snapshot/prepared: state stays prepared, annotation stays draft');

  // Fresh document object = new process view of disk. Nothing auto-transitions.
  loaded = await loadMarkdownDocument(file, { writeAllowed: true, workspaceRelPath: 'recovery.md' });
  read = await readMarkdownBatch(loaded.document, batch.batchId);
  assert.equal(read.state, 'prepared');
  assert.equal(read.events.length, 1);
  assert.equal((await getMarkdownAnnotations(loaded.document)).annotations[0].businessStatus, 'draft');
  passed += 1;
  console.log('[ok] reload after prepared: still prepared (no auto-send / no auto-accept)');

  // Record dispatching, then "crash" before any receipt.
  const dispatching = await recordMarkdownReceipt(loaded.document, { batchId: batch.batchId, type: 'dispatching' });
  assert.equal(dispatching.state, 'dispatching');
  loaded = await loadMarkdownDocument(file, { writeAllowed: true, workspaceRelPath: 'recovery.md' });
  read = await readMarkdownBatch(loaded.document, batch.batchId);
  assert.equal(read.state, 'dispatching');
  assert.deepEqual(read.events.map((e) => e.type), ['prepared', 'dispatching']);
  const view = await getMarkdownAnnotations(loaded.document);
  assert.equal(view.annotations[0].businessStatus, 'draft', 'unconfirmed send must not become submitted');
  assert.equal(view.generation, 1, 'reload/reads must not write the sidecar');
  passed += 1;
  console.log('[ok] simulated crash after dispatching: state stays dispatching, annotation stays draft (unverified send not treated as completed)');

  // The explicit, user-confirmed path can still be recorded after restart; it never resends automatically.
  const unknown = await recordMarkdownReceipt(loaded.document, { batchId: batch.batchId, type: 'unknown', message: 'restart before receipt' });
  assert.equal(unknown.state, 'unknown');
  const confirmed = await recordMarkdownReceipt(loaded.document, { batchId: batch.batchId, type: 'userConfirmed' });
  assert.equal(confirmed.state, 'userConfirmed');
  assert.equal((await getMarkdownAnnotations(loaded.document)).annotations[0].businessStatus, 'submitted');
  read = await readMarkdownBatch((await loadMarkdownDocument(file, { writeAllowed: true, workspaceRelPath: 'recovery.md' })).document, batch.batchId);
  assert.deepEqual(read.events.map((e) => e.type), ['prepared', 'dispatching', 'unknown', 'userConfirmed']);
  passed += 1;
  console.log('[ok] after restart: unknown → userConfirmed explicit path works; event log retains full sequence');

  const raw = await readFile(join(file + '.workbench', 'batches', batch.batchId, 'events.jsonl'), 'utf8');
  assert.equal(raw.trim().split('\n').length, 4);
  assert.equal(raw.includes('"type":"accepted"'), false);
  passed += 1;
  console.log('[ok] no synthetic accepted event after interrupted send; only explicit userConfirmed');

  // A definite prompt rejection after dispatching records failed (and is not userConfirmed/accepted).
  const docNow = (await loadMarkdownDocument(file, { writeAllowed: true, workspaceRelPath: 'recovery.md' })).document;
  const afterConfirm = await getMarkdownAnnotations(docNow);
  // v2.3: the confirmed annotation is submitted now, so the failed-branch drill
  // needs a fresh draft (sent comments are immutable and cannot be re-batched).
  const failStart = docNow.projection.T.indexOf('崩溃恢复');
  const failDraft = await mutateMarkdownAnnotations(docNow, {
    op: 'create', opId: 'op-rec-fail-draft', baseRevisionSha256: docNow.revisionSha256,
    baseGeneration: afterConfirm.generation, start: failStart, end: failStart + 4, body: '失败分支草稿',
  });
  const b2 = await createMarkdownBatch(docNow, {
    baseRevisionSha256: docNow.revisionSha256, baseGeneration: failDraft.generation,
    annotationIds: [failDraft.annotation.id], generalNote: '失败回执分支',
  });
  await recordMarkdownReceipt((await loadMarkdownDocument(file, { writeAllowed: true, workspaceRelPath: 'recovery.md' })).document, { batchId: b2.batchId, type: 'dispatching' });
  const failed = await recordMarkdownReceipt((await loadMarkdownDocument(file, { writeAllowed: true, workspaceRelPath: 'recovery.md' })).document, { batchId: b2.batchId, type: 'failed', message: 'simulated prompt rejection' });
  assert.equal(failed.state, 'failed');
  const failedRead = await readMarkdownBatch((await loadMarkdownDocument(file, { writeAllowed: true, workspaceRelPath: 'recovery.md' })).document, b2.batchId);
  assert.deepEqual(failedRead.events.map((e) => e.type), ['prepared', 'dispatching', 'failed']);
  assert.equal(failedRead.events[2].message, 'simulated prompt rejection');
  passed += 1;
  console.log('[ok] definite prompt rejection: dispatching → failed, recorded without accepted/userConfirmed');
  console.log(`ALL MD RECOVERY DRILL TESTS PASSED (${passed} checks)`);
} finally {
  await rm(work, { recursive: true, force: true });
}

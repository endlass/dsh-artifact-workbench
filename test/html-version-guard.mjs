/**
 * Phase 1A — H5 seen-version guard: old open annotations never enter the new
 * revision's active list or the send set; they stay in sidecar history.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  loadAnnotationFile, mutateHtmlAnnotations, readHtmlAnnotations, saveAnnotationFile,
} from '../lib/annotations.mjs';

const work = await mkdtemp(join(tmpdir(), 'wb-html-version-'));
const file = join(work, 'report.html');
const shaOf = (text) => createHash('sha256').update(text).digest('hex');
const vA = '<!doctype html><h1 id="title">A 版标题</h1>';
const vB = '<!doctype html><h1 id="title">B 版新标题</h1>';
const shaA = shaOf(vA);
const shaB = shaOf(vB);
const author = { id: 'local', name: '测试' };

try {
  await writeFile(file, vA);
  let result = await mutateHtmlAnnotations(file, shaA, {
    op: 'create', baseSha: shaA, selector: '#title', textQuote: 'A 版标题',
    xNorm: 0.4, yNorm: 0.2, scrollY: 0, tag: 'h1', body: '旧版意见',
  }, author);
  assert.equal(result.annotations.length, 1);
  assert.equal(result.annotations[0].viewState, 'current');
  assert.equal(result.annotations[0].seenSha256, shaA);
  const oldId = result.annotations[0].id;
  const oldSidecar = JSON.parse(await readFile(`${file}.workbench/annotations.json`, 'utf8'));
  assert.equal(oldSidecar.annotations[0].status, 'open', 'old record stays open, not silently resolved');
  assert.equal(oldSidecar.annotations[0].history[0].deckSha, shaA);
  assert.equal(oldSidecar.annotations[0].seenDeckSha, shaA);

  result = await mutateHtmlAnnotations(file, shaA, { op: 'resolve', baseSha: shaA, id: oldId }, author);
  assert.equal(result.annotations[0].status, 'resolved');
  result = await mutateHtmlAnnotations(file, shaA, { op: 'reopen', baseSha: shaA, id: oldId }, author);
  assert.equal(result.annotations[0].status, 'open', 'current-version reopen still works');

  await writeFile(file, vB);
  const sidecarBeforeRead = await readFile(`${file}.workbench/annotations.json`, 'utf8');
  await assert.rejects(
    () => mutateHtmlAnnotations(file, shaA, { op: 'create', baseSha: shaA, selector: '#title', body: '已过时视图' }, author),
    (error) => error.code === 'stale' && error.status === 409 && error.currentSha === shaB,
    'the lock re-reads the file and rejects a sha captured before an external rewrite',
  );
  assert.equal(await readFile(`${file}.workbench/annotations.json`, 'utf8'), sidecarBeforeRead);
  const readB = await readHtmlAnnotations(file, shaB);
  assert.equal(readB.annotations.length, 0, 'old open must not be returned as a current candidate');
  assert.equal(readB.annotationsHistory.length, 1);
  assert.equal(readB.annotationsHistory[0].viewState, 'old');
  assert.equal(readB.annotationsHistory[0].seenSha256, shaA);
  assert.equal(readB.annotationsHistory[0].status, 'open');
  assert.equal(await readFile(`${file}.workbench/annotations.json`, 'utf8'), sidecarBeforeRead, 'read is side-effect free');

  for (const op of ['resolve', 'reopen', 'reply', 'delete']) {
    await assert.rejects(
      () => mutateHtmlAnnotations(file, shaB, { op, baseSha: shaB, id: oldId, body: 'x' }, author),
      (error) => error.code === 'stale' && error.status === 409 && error.currentSha === shaB,
      `${op} on an old H5 annotation must be refused`,
    );
  }
  await assert.rejects(
    () => mutateHtmlAnnotations(file, shaB, { op: 'create', selector: '#title', body: '缺版本' }, author),
    (error) => error.code === 'seen-version-required' && error.status === 400,
  );
  await assert.rejects(
    () => mutateHtmlAnnotations(file, shaB, { op: 'create', baseSha: shaA, selector: '#title', body: '旧视图新建' }, author),
    (error) => error.code === 'stale' && error.status === 409,
  );
  assert.equal(JSON.parse(await readFile(`${file}.workbench/annotations.json`, 'utf8')).annotations.length, 1, 'rejected writes change nothing');

  result = await mutateHtmlAnnotations(file, shaB, {
    op: 'create', baseSha: shaB, selector: '#title', textQuote: 'B 版新标题',
    xNorm: 0.4, yNorm: 0.2, scrollY: 0, tag: 'h1', body: '新版意见',
  }, author);
  assert.equal(result.annotations.length, 1, 'only the current-version annotation is current');
  assert.equal(result.annotations[0].body, '新版意见');
  assert.equal(result.annotationsHistory.length, 1, 'old annotation still exists in history');
  assert.equal(result.annotationsHistory[0].id, oldId);

  // Missing evidence (no history deckSha) is never promoted to current.
  const withUnknown = await loadAnnotationFile(file, shaB, 'html');
  withUnknown.annotations.push({
    id: 'unknown-history', format: 'html', slideId: 1, slideIndex: 0, slideTextSha1: '',
    anchor: { kind: 'html-dom', selector: '#title', textQuote: '', tag: 'h1', xNorm: 0.4, yNorm: 0.2, scrollY: 0, page: 1, scope: 'element' },
    body: '来源不明', author, createdAt: '2026-12-17T00:00:00.000Z', updatedAt: '2026-12-17T00:00:00.000Z',
    status: 'open', resolvedAt: null, replies: [], history: [],
  });
  await saveAnnotationFile(file, withUnknown);
  const afterUnknown = await readHtmlAnnotations(file, shaB);
  assert.equal(afterUnknown.annotations.length, 1);
  assert.equal(afterUnknown.annotationsHistory.length, 2);
  assert.equal(afterUnknown.annotationsHistory.find((a) => a.id === 'unknown-history').viewState, 'unknown');
  await assert.rejects(
    () => mutateHtmlAnnotations(file, shaB, { op: 'resolve', baseSha: shaB, id: 'unknown-history' }, author),
    (error) => error.code === 'stale',
  );

  // Returning to A restores A's old record by pure derivation; nothing was migrated.
  await writeFile(file, vA);
  const readAgainA = await readHtmlAnnotations(file, shaA);
  assert.equal(readAgainA.annotations.length, 1);
  assert.equal(readAgainA.annotations[0].id, oldId);
  assert.equal(readAgainA.annotations[0].viewState, 'current');
  assert.equal(readAgainA.annotationsHistory.find((a) => a.id === result.annotations[0].id).viewState, 'old');

  // Old sidecars have no seenDeckSha: fall back only to the immutable created event.
  const legacy = await loadAnnotationFile(file, shaA, 'html');
  delete legacy.annotations.find((a) => a.id === oldId).seenDeckSha;
  await saveAnnotationFile(file, legacy);
  const readLegacy = await readHtmlAnnotations(file, shaA);
  assert.equal(readLegacy.annotations.length, 1);
  assert.equal(readLegacy.annotations[0].seenSha256, shaA);

  const wb = await readFile(new URL('../src/client/legacy/workbench.js', import.meta.url), 'utf8');
  assert.ok(wb.includes('baseSha: seenSha'));
  assert.ok(wb.includes('fresh.deckSha !== viewed || fresh.deckSha !== currentDeck.sha256'));
  assert.ok(wb.includes("annotation.viewState === 'current'"));

  console.log('ALL H5 VERSION GUARD TESTS PASSED');
} finally {
  await rm(work, { recursive: true, force: true });
}

/**
 * Phase 1C — shared feedback targets/brief/delivery and PPTX thin integration.
 * Pure synthetic inventories; no LibreOffice, desktop or user data needed.
 */
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

import { makeAnnotation, repairAnnotations, mutateAnnotations } from '../lib/annotations.mjs';
import { pptxAdapter } from '../lib/artifacts/pptx.mjs';
import { collectPptxTargets, validatePptxTarget, createdDeckSha } from '../src/client/feedback/targets.js';
import { buildFeedbackBrief, escapeFeedback, selectedTargets, renderFeedbackPreview } from '../src/client/feedback/brief.js';
import { DELIVERY_LABELS, deliverViaInsert, deliverViaCopy, classifyDirectOutcome, mayFallbackAfterDirect } from '../src/client/feedback/delivery.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log('[ok] ' + name); };
const shape = (shapeId, name, textSha1, textPreview, left = 100, top = 200) => ({ shapeId, name, textSha1, textPreview, hasText: true, left, top, width: 250, height: 80 });
const slide = (slideId, index, shapes) => ({ slideId, index, textSha1: 'slide-' + index, shapes });
const inv = (slides) => ({ format: 'pptx', slides, slideWidthEmu: 1000, slideHeightEmu: 750 });
const sha = (text) => createHash('sha256').update(text).digest('hex');
const work = await mkdtemp(join(tmpdir(), 'wb-pptx-feedback-'));

try {
  const shapes = [shape(7, '预算', 'budget', '预算编制说明'), shape(2, '说明', 'note', '备注文本')];
  const slides = [slide(256, 0, shapes)];
  const annotation = makeAnnotation({ inventory: inv(slides), payload: { slideIndex: 0, shapeIds: [7], pointNorm: { x: 0.2, y: 0.2 }, body: '请补充负责人和截止日' }, author: { name: 't' }, sha: 'a'.repeat(64) });
  let got = collectPptxTargets({ annotations: [annotation], slides, deckSha: 'a'.repeat(64), fileLabel: '/private/secret/deck.pptx' });
  assert.equal(got.targets.length, 1);
  const target = got.targets[0];
  assert.equal(target.locationLabel, '第 1 页 · 形状「预算」');
  assert.equal(target.excerpt, '预算编制说明');
  assert.equal(target.body, '请补充负责人和截止日');
  assert.equal(target.checkedByDefault, false, 'existing open comments are unchecked by default');
  assert.equal(target.selectable, true);
  assert.equal(target.fileLabel, 'deck.pptx', 'only the basename is exposed');
  assert.equal(JSON.stringify(target).includes('history'), false, 'no audit/history fields leak into a target');
  assert.equal(validatePptxTarget(annotation, slides).annotationId, annotation.id);
  assert.equal(validatePptxTarget({ ...annotation, anchor: { ...annotation.anchor, shapeId: 999 } }, slides), null);
  assert.equal(validatePptxTarget({ ...annotation, status: 'resolved' }, slides), null);
  got = collectPptxTargets({ annotations: [{ ...annotation, id: 'unknown', history: [] }, { ...annotation, id: 'old', history: [{ type: 'created', deckSha: 'b'.repeat(64) }] }], slides, deckSha: 'a'.repeat(64), fileLabel: 'deck.pptx' });
  assert.equal(got.targets.length, 1);
  assert.equal(got.targets[0].viewState, 'old');
  assert.equal(got.skipped[0].reason, 'source-unknown');
  assert.equal(createdDeckSha({ history: [{ type: 'created', deckSha: 'A'.repeat(64) }] }), 'a'.repeat(64));
  ok('1C-1 targets：仅 open+原生锚点通过的 PPTX 候选；默认不勾选；来源不明/失锚不入列；无审计字段');

  // Two-round slide reorder: repair follows slideId; preview page label follows current slideIndex.
  const reordered = [slide(999, 0, []), slide(256, 1, [shape(7, '预算', 'budget', '预算编制说明')])];
  const repaired = repairAnnotations([JSON.parse(JSON.stringify(annotation))], inv(reordered), 'b'.repeat(64), 'pptx').annotations[0];
  assert.equal(repaired.slideIndex, 1);
  assert.equal(validatePptxTarget(repaired, reordered) != null, true);
  const reorderedTarget = collectPptxTargets({ annotations: [repaired], slides: reordered, deckSha: 'b'.repeat(64), fileLabel: 'deck.pptx' }).targets[0];
  assert.equal(reorderedTarget.page, 2);
  assert.ok(reorderedTarget.locationLabel.startsWith('第 2 页'));
  assert.equal(reorderedTarget.viewState, 'old');

  // Shape replacement: old text moved 7→12 while 7 is reused by a different object; B-01 conflict orphans the multi-shape item.
  const moved = repairAnnotations([JSON.parse(JSON.stringify(annotation))], inv([slide(256, 0, [shape(7, '截止日期', 'due', '截止日期'), shape(12, '预算', 'budget', '预算编制说明')])]), 'c'.repeat(64), 'pptx').annotations[0];
  assert.equal(moved.anchor.shapeId, 12);
  assert.equal(collectPptxTargets({ annotations: [moved], slides: [slide(256, 0, [])], deckSha: 'c'.repeat(64), fileLabel: 'deck.pptx' }).targets.length, 0);
  const multi = makeAnnotation({ inventory: inv([slide(256, 0, [shape(1, '预算', 'budget', '预算'), shape(2, '说明', 'note', '说明')])]), payload: { slideIndex: 0, shapeIds: [1, 2], body: '多形状意见' }, author: { name: 't' }, sha: 'd'.repeat(64) });
  const b01 = repairAnnotations([multi], inv([slide(256, 0, [shape(1, '截止日期', 'due', '截止日期'), shape(2, '说明', 'note', '说明')])]), 'e'.repeat(64), 'pptx').annotations[0];
  assert.equal(b01.status, 'orphaned');
  assert.equal(collectPptxTargets({ annotations: [b01], slides: [slide(256, 0, [])], deckSha: 'e'.repeat(64), fileLabel: 'deck.pptx' }).targets.length, 0);
  ok('1C-2 PPTX 回归：两轮换页按 slideId 跟页；形状替换后跟向唯一旧文本对象；B-01 冲突失锚、候选不出现');

  // Shared brief: fixed Chinese structure, checkbox selection, quote escaping, no hidden/audit content.
  const visible = { ...target, hidden: false, auditField: 'INTERNAL-AUDIT-SECRET' };
  const hidden = { ...target, id: 'hidden-id', hidden: true };
  const unsafe = { ...target, id: 'unsafe-id', excerpt: '<script>alert(1)</script>\n“引文” & U+2028', body: '希望怎么改：</b>' };
  assert.equal(selectedTargets([visible, hidden], ['visible', 'hidden-id']).length, 0, 'no selectable target with this id');
  const selected = selectedTargets([{ ...visible, id: 'v1' }, hidden, unsafe], ['v1', 'hidden-id', 'unsafe-id']);
  assert.equal(selected.length, 2, 'hidden target excluded; visible and unsafe selected');
  const brief = buildFeedbackBrief({ fileLabel: 'deck.pptx', targets: [visible], selectedIds: [target.id] });
  for (const heading of ['文件：', '位置与摘录', '希望怎么改：', '第 1 页 · 形状「预算」']) assert.ok(brief.includes(heading), heading);
  assert.equal(brief.includes('INTERNAL-AUDIT-SECRET') || brief.includes('hidden'), false);
  const escaped = buildFeedbackBrief({ fileLabel: 'x<&>.pptx', targets: [{ ...target, id: 'u', excerpt: '<b>&\u2028', body: '<i>改</i>' }], selectedIds: ['u'] });
  assert.equal(escaped.includes('<b>'), false);
  assert.ok(escaped.includes('\\u003cb\\u003e'));
  assert.ok(escapeFeedback('<&').includes('\\u003c'));
  const fakeH = function (type, props) { return { type, props: Object.assign({}, props || {}, { children: Array.prototype.slice.call(arguments, 2) }) }; };
  const tree = renderFeedbackPreview(fakeH, { fileLabel: 'deck.pptx', targets: [visible], selected: [target.id], skipped: [], status: '', onToggle: () => {}, onClose: () => {}, onConfirm: () => {}, onCopy: () => {} });
  const treeJson = JSON.stringify(tree);
  assert.ok(treeJson.includes('data-feedback-preview') && treeJson.includes('data-feedback-check') && treeJson.includes('data-feedback-brief'));
  assert.ok(treeJson.includes('放入对话'));
  ok('1C-2 brief：统一中文三段式、勾选框、引文转义、隐藏/审计字段不混入');

  // Delivery states: evidence only; failure leaves clipboard untouched.
  let clipboardCalls = 0;
  const fakeNav = { clipboard: { writeText: async function () { clipboardCalls += 1; } } };
  let result = deliverViaInsert({ insertQuote: function (text) { assert.equal(text, 'brief'); return true; } }, 'brief');
  assert.deepEqual(result, { state: 'inserted', label: '已填入，尚未发送' });
  result = deliverViaInsert({ insertQuote: function () { return false; } }, 'brief');
  assert.equal(result.state, 'failed');
  assert.equal(clipboardCalls, 0, 'insert failure never overwrites the clipboard');
  result = deliverViaInsert(null, 'brief');
  assert.equal(result.state, 'failed');
  assert.equal(clipboardCalls, 0);
  assert.equal((await deliverViaCopy(fakeNav, 'brief')).state, 'copied');
  assert.equal(clipboardCalls, 1);
  assert.equal((await deliverViaCopy({ clipboard: { writeText: async function () { throw new Error('denied'); } } }, 'brief')).state, 'failed');
  assert.equal(classifyDirectOutcome({ ok: true, accepted: true }), 'accepted');
  assert.equal(classifyDirectOutcome({ ok: true }), 'unknown');
  assert.equal(classifyDirectOutcome({ ok: false }), 'failed');
  assert.equal(classifyDirectOutcome({ ok: false, unknown: true }), 'unknown');
  assert.equal(mayFallbackAfterDirect('unknown'), false, 'unknown direct-send result never auto-falls back/retries');
  assert.equal(DELIVERY_LABELS.accepted, '会话已受理');
  assert.equal(DELIVERY_LABELS.unknown, '结果待确认');
  ok('1C-3 delivery：仅按证据提示五态；插入失败不自动写剪贴板；unknown 不自动回退/重发');

  // PPTX adapter CAS: baseSha is required for create and rechecked against the file inside the lock.
  const file = join(work, 'deck.pptx');
  await writeFile(file, 'pptx-v1', 'utf8');
  const a = sha('pptx-v1'); const b = sha('pptx-v2');
  let count = 0;
  const basePayload = { op: 'create', slideIndex: 0, shapeId: 7, pointNorm: { x: 0.2, y: 0.2 }, body: 'CAS 意见' };
  for (const p of [basePayload, { ...basePayload, baseSha: '' }, { ...basePayload, baseSha: 'f'.repeat(64) }]) {
    await assert.rejects(() => pptxAdapter.mutateAnnotations({ path: file, sha: a, inventory: inv(slides), payload: p, author: { name: 't' } }), (e) => e.status === (p.baseSha ? 409 : 400));
  }
  let created = await pptxAdapter.mutateAnnotations({ path: file, sha: a, inventory: inv(slides), payload: { ...basePayload, baseSha: a }, author: { name: 't' } });
  assert.equal(created.annotations.length, 1); count += 1;
  const id = created.annotations[0].id;
  await writeFile(file, 'pptx-v2', 'utf8');
  await assert.rejects(() => pptxAdapter.mutateAnnotations({ path: file, sha: a, inventory: inv(slides), payload: { ...basePayload, baseSha: a }, author: { name: 't' } }), (e) => e.code === 'stale' && e.currentSha === b);
  await assert.rejects(() => pptxAdapter.mutateAnnotations({ path: file, sha: b, inventory: inv(slides), payload: { ...basePayload, baseSha: a }, author: { name: 't' } }), (e) => e.code === 'stale' && e.currentSha === b);
  await assert.rejects(() => pptxAdapter.mutateAnnotations({ path: file, sha: b, inventory: inv(slides), payload: { op: 'update', id, body: 'x', baseSha: a }, author: { name: 't' } }), (e) => e.code === 'stale');
  created = await pptxAdapter.mutateAnnotations({ path: file, sha: b, inventory: inv(slides), payload: { ...basePayload, body: 'B 版意见', baseSha: b }, author: { name: 't' } });
  assert.equal(created.annotations.length, 2);
  const wb = await readFile(new URL('../src/client/legacy/workbench.js', import.meta.url), 'utf8');
  assert.ok(wb.includes('baseSha: currentDeck.sha256'));
  assert.ok(wb.includes('payload.baseSha = draftValue.baseSha'));
  assert.ok(wb.includes('collectPptxTargets') && wb.includes('renderFeedbackPreview') && wb.includes('deliverViaInsert'));
  assert.equal(wb.includes("navigator.clipboard.writeText(text)"), true, 'old paths stay for non-PPTX; PPTX branch uses the new delivery');
  ok('1C-4 PPTX CAS：create/update 缺 baseSha 400，旧视图 409 + currentSha，锁内重读发现换版；成功路径仍可写');

  console.log('ALL PPTX FEEDBACK TESTS PASSED (' + passed + ' checks)');
} finally {
  await rm(work, { recursive: true, force: true });
}

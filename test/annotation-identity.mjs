/**
 * P0 回归：repairAnnotations 的"同 ID 异内容"身份一致性矩阵
 *   node test/annotation-identity.mjs
 *
 * 背景（2026-12-13 复现）：原形状（shapeId=7，预算）迁到 shapeId=12，而新形状
 * （截止日期）复用了 7。旧实现无条件相信 `entry.shapeId === anchor.shapeId`，直接把批注
 * 绑到"截止日期"，还因为 previousShapeId === matchedShapeId 判定 changed=false，
 * 静默覆盖 anchor.textSha1 且 repaired=0 / orphaned=0。
 *
 * 本文件锁定修复后的判定矩阵；不启动 DSH，不读写用户目录。
 */
import assert from 'node:assert/strict';

import { makeAnnotation, repairAnnotations } from '../lib/annotations.mjs';

const shape = (shapeId, name, textSha1, left, top, width = 250, height = 80) => ({
  shapeId, name, textSha1, left, top, width, height,
});
const slide = (slideId, index, shapes) => ({ slideId, index, textSha1: `slide-${index}`, shapes });
const inventory = (slides) => ({
  format: 'pptx', slideWidthEmu: 1000, slideHeightEmu: 750, slides,
});
const source = () => ({
  id: 'ann-1',
  format: 'pptx',
  slideId: 256,
  slideIndex: 0,
  status: 'open',
  anchor: {
    shapeId: 7,
    shapeName: '预算',
    textSha1: 'budget',
    bboxEmu: { left: 100, top: 200, width: 250, height: 80 },
    internal: 'keep',
  },
  history: [],
});
const repair = (annotation, slides) => {
  const result = repairAnnotations([annotation], inventory(slides), 'deck-sha', 'pptx');
  return { item: result.annotations[0], report: result.report };
};
const anchorSnapshot = (item) => JSON.stringify({
  shapeId: item.anchor.shapeId,
  shapeName: item.anchor.shapeName,
  textSha1: item.anchor.textSha1,
  bboxEmu: item.anchor.bboxEmu,
});

let cases = 0;
function check(name, fn) {
  fn();
  cases += 1;
  console.log(`[ok] ${name}`);
}

check('1. 原对象 7→12、7 空置：跟到 12', () => {
  const annotation = source();
  const before = anchorSnapshot(annotation);
  const { item, report } = repair(annotation, [slide(256, 0, [shape(12, '预算', 'budget', 100, 200)])]);
  assert.equal(item.status, 'open');
  assert.equal(item.anchor.shapeId, 12);
  assert.equal(item.anchor.shapeName, '预算');
  assert.equal(item.anchor.textSha1, 'budget');
  assert.equal(report.repaired, 1);
  assert.equal(report.orphaned, 0);
  assert.notEqual(anchorSnapshot(item), before, '换了 shapeId 必须重写锚点');
});

check('2. 预算 7→12 且“截止日期”复用 7：绝不静默绑到 7', () => {
  const annotation = source();
  const { item, report } = repair(annotation, [slide(256, 0, [
    shape(7, '截止日期', 'due', 700, 600),
    shape(12, '预算', 'budget', 100, 200),
  ])]);
  assert.equal(item.status, 'open');
  assert.equal(item.anchor.shapeId, 12, '必须跟到持有旧 textSha1 的预算形状');
  assert.equal(item.anchor.textSha1, 'budget');
  assert.equal(report.items[0].how, 'text-sha1-over-reused-id');
  assert.equal(report.repaired, 1);
  assert.equal(report.orphaned, 0);
  const reused = item.history.at(-1);
  assert.equal(reused.from.shapeId, 7, '历史里要留下被复用的旧 ID');
});

check('3. 原对象被删、新对象在另一位置复用 7：失锚 + 保留原指纹 + 带候选', () => {
  const annotation = source();
  const before = anchorSnapshot(annotation);
  const { item, report } = repair(annotation, [slide(256, 0, [
    shape(7, '页脚', 'footer', 700, 600),
  ])]);
  assert.equal(item.status, 'orphaned');
  assert.equal(report.orphaned, 1);
  assert.equal(report.repaired, 0);
  assert.equal(anchorSnapshot(item), before, '失锚时严禁改写 anchor 指纹');
  assert.equal(item.reanchorCandidates.length, 1);
  assert.equal(item.reanchorCandidates[0].shapeId, 7);
  assert.equal(item.reanchorCandidates[0].shapeName, '页脚');
  assert.equal(item.history.at(-1).reason, 'id-reused-with-strong-conflict');
});

check('4. 原对象 7 原地微调文案（同位置/同名/无他者持旧 sha）：保持绑定', () => {
  const annotation = source();
  const { item, report } = repair(annotation, [slide(256, 0, [
    shape(7, '预算', 'budget-v2', 100, 200),
  ])]);
  assert.equal(item.status, 'open');
  assert.equal(item.anchor.shapeId, 7);
  assert.equal(item.anchor.textSha1, 'budget-v2', '原地改字应把锚点更新到新文本');
  assert.equal(report.orphaned, 0);
  assert.equal(report.repaired, 0, '原地改字不算 repaired（形状没迁移）');
});

check('5. 清空形状文案：失锚且保留原指纹', () => {
  const annotation = source();
  const before = anchorSnapshot(annotation);
  const { item, report } = repair(annotation, [slide(256, 0, [
    shape(7, '预算', '', 100, 200),
  ])]);
  assert.equal(item.status, 'orphaned');
  assert.equal(report.orphaned, 1);
  assert.equal(anchorSnapshot(item), before);
  assert.equal(item.history.at(-1).reason, 'shape-text-cleared');
});

check('6. 同名但位置剧烈跳变：判定为不可信碰撞（不认亲）', () => {
  const { item, report } = repair(source(), [slide(256, 0, [
    shape(7, '预算', 'other-text', 800, 650),
  ])]);
  assert.equal(item.status, 'orphaned');
  assert.equal(report.orphaned, 1);
  assert.equal(item.history.at(-1).reason, 'id-reused-with-strong-conflict');
});

check('7. 同名同位置但宽高比剧变：判定为不可信碰撞', () => {
  const { item } = repair(source(), [slide(256, 0, [
    shape(7, '预算', 'other-text', 100, 200, 900, 30),
  ])]);
  assert.equal(item.status, 'orphaned');
  assert.equal(item.history.at(-1).reason, 'id-reused-with-strong-conflict');
});

check('8. 同页两个形状都持有旧 textSha1：歧义失锚，不猜', () => {
  const before = anchorSnapshot(source());
  const annotation = source();
  const { item, report } = repair(annotation, [slide(256, 0, [
    shape(7, '截止日期', 'due', 700, 600),
    shape(12, '预算', 'budget', 100, 200),
    shape(13, '预算副本', 'budget', 100, 300),
  ])]);
  assert.equal(item.status, 'orphaned');
  assert.equal(report.orphaned, 1);
  assert.equal(anchorSnapshot(item), before);
  assert.equal(item.history.at(-1).reason, 'ambiguous-text-sha1-on-slide');
  assert.equal(item.reanchorCandidates.length, 2);
});

check('9. 旧文本出现在另一页：只给候选，不自动跨页绑定', () => {
  const before = anchorSnapshot(source());
  const annotation = source();
  const { item, report } = repair(annotation, [
    slide(256, 0, [shape(7, '截止日期', 'due', 700, 600)]),
    slide(300, 1, [shape(20, '预算', 'budget', 100, 200)]),
  ]);
  assert.equal(item.status, 'orphaned');
  assert.equal(report.orphaned, 1);
  assert.equal(anchorSnapshot(item), before);
  assert.equal(item.history.at(-1).reason, 'text-sha1-found-on-other-slide');
  assert.deepEqual(item.reanchorCandidates.map((candidate) => candidate.shapeId), [20]);
});

check('10. 页面重排：按 slideId 跟页，只更新 slideIndex', () => {
  const { item, report } = repair(source(), [
    slide(300, 0, []),
    slide(301, 1, []),
    slide(302, 2, []),
    slide(256, 3, [shape(7, '预算', 'budget', 100, 200)]),
  ]);
  assert.equal(item.slideId, 256);
  assert.equal(item.slideIndex, 3);
  assert.equal(item.status, 'open');
  assert.equal(report.repaired, 1);
});

check('11. 复制页：同 ID/同文本的两页，仍按原 slideId 绑定', () => {
  const { item, report } = repair(source(), [
    slide(256, 0, [shape(7, '预算', 'budget', 100, 200)]),
    slide(900, 1, [shape(7, '预算', 'budget', 100, 200)]),
  ]);
  assert.equal(item.slideId, 256);
  assert.equal(item.anchor.shapeId, 7);
  assert.equal(item.status, 'open');
  assert.equal(report.orphaned, 0);
});

check('12. 老批注没有 bbox 指纹：文案一变就失锚（不靠 ID 认亲）', () => {
  const annotation = source();
  delete annotation.anchor.bboxEmu;
  const { item, report } = repair(annotation, [slide(256, 0, [
    shape(7, '预算', 'budget-v2', 100, 200),
  ])]);
  assert.equal(item.status, 'orphaned');
  assert.equal(report.orphaned, 1);
  assert.equal(item.history.at(-1).reason, 'id-reused-with-strong-conflict');
});

check('13. 文本未变：行为不变（不误报失锚）', () => {
  const { item, report } = repair(source(), [slide(256, 0, [
    shape(7, '预算', 'budget', 100, 200),
  ])]);
  assert.equal(item.status, 'open');
  assert.equal(report.repaired, 0);
  assert.equal(report.orphaned, 0);
  assert.equal(item.reanchorCandidates, undefined);
});

const realAnnotation = (shapes, shapeIds) => makeAnnotation({
  inventory: inventory([slide(256, 0, shapes)]),
  payload: { slideIndex: 0, shapeIds, body: '关联形状身份回归' },
  author: { name: 'gate0' },
  sha: 'deck-before',
});

check('14. 真实单形状批注：主锚 7→12 被复用，shapeIds/relatedShapes 必须一起跟到 12', () => {
  const annotation = realAnnotation([
    shape(7, '预算', 'budget', 100, 200),
    shape(2, '说明', 'note', 400, 300),
  ], [7]);
  const { item, report } = repair(annotation, [slide(256, 0, [
    shape(7, '截止日期', 'due', 700, 600),
    shape(12, '预算', 'budget', 100, 200),
    shape(2, '说明', 'note', 400, 300),
  ])]);
  assert.equal(item.status, 'open');
  assert.equal(item.anchor.shapeId, 12);
  assert.deepEqual(item.anchor.shapeIds, [12], 'shapeIds 不能留在被复用的旧 7');
  assert.deepEqual(
    item.anchor.relatedShapes.map((entry) => [entry.shapeId, entry.name, entry.textSha1]),
    [[12, '预算', 'budget']],
    'relatedShapes 不能指向「截止日期」',
  );
  assert.equal(report.repaired, 1);
  assert.equal(report.orphaned, 0);
});

check('15. 多形状批注：关联形状 1 被「截止日期」复用 → 整条失锚且保留旧指纹', () => {
  const annotation = realAnnotation([
    shape(1, '预算', 'budget', 100, 200),
    shape(2, '说明', 'note', 400, 300),
  ], [1, 2]);
  const beforeAnchor = JSON.parse(JSON.stringify(annotation.anchor));
  const { item, report } = repair(annotation, [slide(256, 0, [
    shape(1, '截止日期', 'due', 700, 600),
    shape(2, '说明', 'note', 400, 300),
  ])]);
  assert.equal(item.status, 'orphaned');
  assert.equal(report.orphaned, 1);
  assert.equal(report.repaired, 0);
  assert.deepEqual(item.anchor, beforeAnchor, '失锚时 origin 指纹（含 relatedShapes/shapeIds）逐字段不变');
  assert.equal(item.history.at(-1).reason, 'related-id-reused-with-strong-conflict');
  assert.deepEqual(item.reanchorCandidates.map((entry) => entry.shapeId), [1]);
});

check('16. 多形状批注：关联形状 1 合法迁至 11（旧文本唯一）且 1 被复用 → 跟随并计入 repaired', () => {
  const annotation = realAnnotation([
    shape(1, '预算', 'budget', 100, 200),
    shape(2, '说明', 'note', 400, 300),
  ], [1, 2]);
  const { item, report } = repair(annotation, [slide(256, 0, [
    shape(1, '截止日期', 'due', 700, 600),
    shape(11, '预算', 'budget', 100, 200),
    shape(2, '说明', 'note', 400, 300),
  ])]);
  assert.equal(item.status, 'open');
  assert.equal(report.orphaned, 0);
  assert.equal(report.repaired, 1);
  assert.deepEqual(item.anchor.shapeIds, [11, 2]);
  assert.deepEqual(item.anchor.relatedShapes.map((entry) => entry.shapeId), [11, 2]);
  assert.equal(item.anchor.relatedShapes.some((entry) => entry.name === '截止日期'), false);
});

check('17. 多形状批注：关联形状原地改字（同名同几何、无旧指纹持有者）保持绑定', () => {
  const annotation = realAnnotation([
    shape(1, '预算', 'budget', 100, 200),
    shape(2, '说明', 'note', 400, 300),
  ], [1, 2]);
  const { item, report } = repair(annotation, [slide(256, 0, [
    shape(1, '预算', 'budget-v2', 100, 200),
    shape(2, '说明', 'note', 400, 300),
  ])]);
  assert.equal(item.status, 'open');
  assert.equal(report.orphaned, 0);
  assert.equal(item.anchor.relatedShapes[0].textSha1, 'budget-v2');
  assert.deepEqual(item.anchor.shapeIds, [1, 2]);
});

console.log(`ALL ANNOTATION IDENTITY TESTS PASSED (${cases} cases)`);

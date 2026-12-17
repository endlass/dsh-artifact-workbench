/**
 * Phase 1B: pure current/history derivation for the Markdown reader.
 * No React, DOM, network or sidecar writes live here. Tab switches and reads
 * call this function and never resolve/hide annotations or rewrite origins.
 */
import { deriveReviewState, annotationScope, annotationVisibility, annotationDisposition } from './review-state.js';

const visible = (a) => annotationVisibility(a) !== 'hidden' && annotationDisposition(a) !== 'dismissed';
const where = (a) => (a && a.location && a.location.state) || 'pending';
const byStart = (a, b) => ((a.origin && a.origin.start) || -1) - ((b.origin && b.origin.start) || -1);

function priorityFor(data, inFlightBatches) {
  const out = [];
  if (data.batchesAudit && data.batchesAudit.tornTail) out.push({ kind: 'corrupt', text: '批次审计记录有损坏，已停止新写入；请先恢复对账。' });
  if (data.approvalLedger && data.approvalLedger.tornTail) out.push({ kind: 'corrupt', text: '签收记录有损坏，暂不能签收。' });
  if (data.annotationsState === 'unavailable') out.push({ kind: 'corrupt', text: '批注记录损坏，正文只读' + (data.annotationsMessage ? '：' + data.annotationsMessage : '；请从侧车备份恢复。') });
  if (data.highlightsState === 'unavailable') out.push({ kind: 'corrupt', text: '个人重点记录损坏，本次不显示也不修改。' });
  const seen = new Set();
  const batches = [];
  for (const batch of (inFlightBatches || [])) {
    if (!batch || !batch.batchId || seen.has(batch.batchId)) continue;
    seen.add(batch.batchId); batches.push(batch);
  }
  if (batches.length) {
    const keys = new Set();
    for (const batch of batches) for (const ref of (batch.annotationRefs || [])) keys.add(String(ref.id) + '@' + String(ref.version));
    out.push({
      kind: 'inflight',
      text: batches.length + ' 个批次在途或结果待确认（' + batches.map((b) => b.state || 'unknown').join(' / ') + '）；相关 ' + keys.size + ' 条意见已锁定，不会自动重发。',
    });
  }
  return out;
}

/** One read-only derivation shared by list, badges and send preview. */
export function deriveReviewView(data, options = {}) {
  const annotations = Array.isArray(data && data.annotations) ? data.annotations : [];
  const highlights = Array.isArray(data && data.highlights) ? data.highlights : [];
  const inFlight = Array.isArray(data && data.inFlightBatches) ? data.inFlightBatches : [];
  const review = data && data.reviewState && Array.isArray(data.reviewState.sendableDraftIds)
    ? data.reviewState
    : deriveReviewState(annotations, { inFlightBatches: inFlight });
  const sendable = new Set(Array.isArray(review.sendableDraftIds) ? review.sendableDraftIds : []);
  const currentDrafts = [];
  const lastUnsentDrafts = [];
  const currentSent = [];
  const historySent = [];
  const historyResolved = [];
  for (const annotation of annotations) {
    if (!visible(annotation)) continue;
    const bound = where(annotation) === 'bound';
    if (annotation.businessStatus === 'draft') (bound ? currentDrafts : lastUnsentDrafts).push(annotation);
    else if (annotation.businessStatus === 'submitted') (bound ? currentSent : historySent).push(annotation);
    else if (annotation.businessStatus === 'resolved') historyResolved.push(annotation);
  }
  currentDrafts.sort(byStart); currentSent.sort(byStart); historySent.sort(byStart); historyResolved.sort(byStart);
  const currentHighlights = [];
  const historyHighlights = [];
  for (const highlight of highlights) (where(highlight) === 'bound' ? currentHighlights : historyHighlights).push(highlight);
  currentHighlights.sort(byStart); historyHighlights.sort(byStart);
  const carryover = (Array.isArray(options.carryover) ? options.carryover : [])
    .filter((item) => item && typeof item.body === 'string' && item.body.trim());
  const hiddenBlocking = []
    .concat(Array.isArray(review.hiddenPendingReviews) ? review.hiddenPendingReviews : [])
    .concat(Array.isArray(review.hiddenOpenSubmitted) ? review.hiddenOpenSubmitted : []);
  const sendableDraftIds = currentDrafts.filter((a) => sendable.has(a.id)).map((a) => a.id);
  return {
    review,
    currentDrafts,
    sendableDraftIds,
    currentSent,
    historySent,
    historyResolved,
    currentHighlights,
    historyHighlights,
    lastUnsentDrafts,
    carryoverInputs: carryover,
    hiddenBlocking,
    priority: priorityFor(data, inFlight),
    counts: {
      current: currentDrafts.length + currentSent.length + currentHighlights.length + lastUnsentDrafts.length + carryover.length,
      history: historySent.length + historyResolved.length + historyHighlights.length,
      currentDrafts: currentDrafts.length,
      sendableDrafts: sendableDraftIds.length,
      currentSent: currentSent.length,
      currentHighlights: currentHighlights.length,
      lastUnsent: lastUnsentDrafts.length + carryover.length,
      historySent: historySent.length,
      historyResolved: historyResolved.length,
      historyHighlights: historyHighlights.length,
    },
  };
}

/** Reasons shown only when the reader actively opens sign-off in ⓘ. */
export function describeSignoffBlockers(view) {
  const review = view.review || {};
  const c = review.counts || {};
  const lines = [];
  for (const code of (Array.isArray(review.blockers) ? review.blockers : [])) {
    if (code === 'sendable-drafts') lines.push('仍有 ' + (c.sendableDrafts || 0) + ' 条本版草稿未发送');
    else if (code === 'stale-drafts') lines.push('仍有 ' + (c.staleDrafts || 0) + ' 条旧版未发草稿（上次没发）');
    else if (code === 'pending-reviews') lines.push('仍有 ' + (c.pendingBlocking || 0) + ' 条旧版已发意见未处理（含隐藏项）');
    else if (code === 'in-flight-batches') lines.push('有 ' + (c.inFlightBatches || 0) + ' 个批次在途或结果待确认');
    else if (code === 'occupied-drafts') lines.push('有 ' + (c.occupiedDrafts || 0) + ' 条草稿已被在途批次占用');
    else lines.push('尚有阻断项：' + code);
  }
  for (const item of (view.priority || [])) if (item.kind === 'corrupt') lines.push(item.text);
  if (Array.isArray(view.hiddenBlocking) && view.hiddenBlocking.length) lines.push('隐藏但仍阻断签收：' + view.hiddenBlocking.length + ' 条（已单列在签收详情）');
  return lines;
}

/** Exports for focused tests; not a second data source. */
export function deriveViewFromDocument(documentData, options) { return deriveReviewView(documentData, options); }
export function isVisibleCurrentDraft(view, id) { return view.sendableDraftIds.includes(id); }
export { annotationScope };

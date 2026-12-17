/**
 * Shared v2.3 review state derivation (used by host store and browser client).
 * draft+pending (old un-sent draft) and submitted+pending (pending review)
 * are deliberately separate; highlights never enter this derivation.
 */
export function annotationKind(annotation) {
  return annotation && annotation.kind === 'document' ? 'comment' : 'comment';
}
export function annotationScope(annotation) {
  return annotation && annotation.scope === 'document' ? 'document' : 'quote';
}
export function annotationVisibility(annotation) {
  return annotation && annotation.visibility === 'hidden' ? 'hidden' : 'visible';
}
export function annotationDisposition(annotation) {
  return annotation && typeof annotation.disposition === 'string' ? annotation.disposition : null;
}
export function annotationOccupiedKey(annotation) {
  return `${annotation.id}@${annotation.version}`;
}
export function batchRefs(batch) {
  const prepared = (batch && Array.isArray(batch.events) ? batch.events : []).find((e) => e && e.type === 'prepared');
  return Array.isArray(prepared && prepared.annotationRefs) ? prepared.annotationRefs : [];
}

/**
 * @param {Array} annotations decorated annotation view (location.state set)
 * @param {{occupiedKeys?: Iterable<string>, inFlightBatches?: Array}} [options]
 */
export function deriveReviewState(annotations, options = {}) {
  const list = Array.isArray(annotations) ? annotations : [];
  const occupied = new Set(options.occupiedKeys || []);
  const comments = list.filter((a) => a && (a.kind === undefined || a.kind === 'comment') && (a.scope === undefined || a.scope === 'quote' || a.scope === 'document'));
  const loc = (a) => (a.location && a.location.state) || 'pending';
  const hidden = (a) => annotationVisibility(a) === 'hidden';
  const dismissed = (a) => annotationDisposition(a) === 'dismissed';
  const isDraft = (a) => a.businessStatus === 'draft';
  const isSubmitted = (a) => a.businessStatus === 'submitted';
  const isResolved = (a) => a.businessStatus === 'resolved';

  const sendableDrafts = comments.filter((a) => !hidden(a) && isDraft(a) && loc(a) === 'bound' && !occupied.has(annotationOccupiedKey(a)));
  const occupiedDrafts = comments.filter((a) => !hidden(a) && isDraft(a) && occupied.has(annotationOccupiedKey(a)));
  const staleDrafts = comments.filter((a) => !hidden(a) && isDraft(a) && loc(a) === 'pending');
  const pendingReviews = comments.filter((a) => !hidden(a) && isSubmitted(a) && loc(a) === 'pending' && !dismissed(a));
  const hiddenPendingReviews = comments.filter((a) => hidden(a) && isSubmitted(a) && loc(a) === 'pending' && !dismissed(a));
  const openSubmittedCurrent = comments.filter((a) => !hidden(a) && isSubmitted(a) && loc(a) === 'bound' && !dismissed(a));
  const hiddenOpenSubmitted = comments.filter((a) => hidden(a) && isSubmitted(a) && loc(a) === 'bound' && !dismissed(a));
  const resolved = comments.filter((a) => !hidden(a) && isResolved(a));
  const hiddenResolved = comments.filter((a) => hidden(a) && isResolved(a));
  const dismissedItems = comments.filter((a) => dismissed(a));
  const visibleComments = comments.filter((a) => !hidden(a));

  const inFlightBatches = Array.isArray(options.inFlightBatches) ? options.inFlightBatches : [];
  const pendingBlocking = [...pendingReviews, ...hiddenPendingReviews];
  const openSubmittedBlocking = [...openSubmittedCurrent, ...hiddenOpenSubmitted];

  const blockers = [];
  if (sendableDrafts.length) blockers.push('sendable-drafts');
  if (staleDrafts.length) blockers.push('stale-drafts');
  if (pendingBlocking.length) blockers.push('pending-reviews');
  if (inFlightBatches.length) blockers.push('in-flight-batches');
  if (occupiedDrafts.length) blockers.push('occupied-drafts');

  return {
    totalComments: comments.length,
    counts: {
      sendableDrafts: sendableDrafts.length,
      sendableQuoteComments: sendableDrafts.filter((a) => annotationScope(a) === 'quote').length,
      sendableDocumentNotes: sendableDrafts.filter((a) => annotationScope(a) === 'document').length,
      staleDrafts: staleDrafts.length,
      occupiedDrafts: occupiedDrafts.length,
      pendingReviews: pendingReviews.length,
      hiddenPendingReviews: hiddenPendingReviews.length,
      pendingBlocking: pendingBlocking.length,
      openSubmittedCurrent: openSubmittedCurrent.length,
      hiddenOpenSubmitted: hiddenOpenSubmitted.length,
      openSubmittedBlocking: openSubmittedBlocking.length,
      resolved: resolved.length,
      hiddenResolved: hiddenResolved.length,
      hidden: comments.filter(hidden).length,
      dismissed: dismissedItems.length,
      visibleComments: visibleComments.length,
      inFlightBatches: inFlightBatches.length,
    },
    sendableDrafts,
    sendableDraftIds: sendableDrafts.map((a) => a.id),
    sendableQuoteIds: sendableDrafts.filter((a) => annotationScope(a) === 'quote').map((a) => a.id),
    sendableDocumentIds: sendableDrafts.filter((a) => annotationScope(a) === 'document').map((a) => a.id),
    staleDrafts,
    occupiedDrafts,
    pendingReviews,
    hiddenPendingReviews,
    pendingBlocking,
    openSubmittedCurrent,
    hiddenOpenSubmitted,
    openSubmittedBlocking,
    resolved,
    hiddenResolved,
    dismissedItems,
    inFlightBatches,
    blockers,
    canApprove: blockers.length === 0,
    needsOpenSubmittedConfirmation: blockers.length === 0 && openSubmittedBlocking.length > 0,
    canSubmit: sendableDrafts.length > 0 || staleDrafts.length > 0,
  };
}


/** R9: prompt.ok alone is not acceptance evidence; require onAccept or result.value.accepted===true. */
export function hasPromptAcceptance(result, acceptedByCallback) {
  if (!result || result.ok !== true) return false;
  return acceptedByCallback === true || !!(result.value && result.value.accepted === true);
}

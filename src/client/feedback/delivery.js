/**
 * Shared delivery results. A label is only returned with evidence from the
 * operation that actually happened. In particular, a failed insertion never
 * writes the clipboard and an unknown direct-send result is never retried or
 * converted into an insertion by this module.
 */
export const DELIVERY_LABELS = Object.freeze({
  inserted: '已填入，尚未发送',
  copied: '已复制',
  accepted: '会话已受理',
  unknown: '结果待确认',
  failed: '失败',
});

export function deliveryLabel(state) {
  return DELIVERY_LABELS[state] || DELIVERY_LABELS.failed;
}

/** Try the host's non-destructive quote action only; never touch the clipboard. */
export function deliverViaInsert(inputActions, text) {
  let inserted = false;
  try {
    inserted = !!(inputActions && typeof inputActions.insertQuote === 'function' && inputActions.insertQuote(String(text || '')));
  } catch (error) {
    inserted = false;
  }
  return inserted
    ? { state: 'inserted', label: DELIVERY_LABELS.inserted }
    : { state: 'failed', label: DELIVERY_LABELS.failed, message: '未能自动填入输入框；原草稿未被修改。请点「复制简报」后手动粘贴。' };
}

/** Explicit user-clicked copy; success is reported only after writeText resolves. */
export async function deliverViaCopy(navigatorLike, text) {
  const clipboard = navigatorLike && navigatorLike.clipboard;
  if (!clipboard || typeof clipboard.writeText !== 'function') {
    return { state: 'failed', label: DELIVERY_LABELS.failed, message: '当前环境不支持写入剪贴板，请手动复制简报。' };
  }
  try {
    await clipboard.writeText(String(text || ''));
    return { state: 'copied', label: DELIVERY_LABELS.copied };
  } catch (error) {
    return { state: 'failed', label: DELIVERY_LABELS.failed, message: '复制失败，请手动复制简报。' };
  }
}

/** Evidence-based classification for a direct prompt result. Unknown never falls back. */
export function classifyDirectOutcome(result) {
  if (result && result.ok === true && result.accepted === true) return 'accepted';
  if (result && result.ok === true) return 'unknown';
  if (result && result.unknown === true) return 'unknown';
  return 'failed';
}

export function mayFallbackAfterDirect(state) { return state === 'failed'; }

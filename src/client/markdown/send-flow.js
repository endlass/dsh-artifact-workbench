/**
 * Phase 1B: pure selection/carryover helpers for Markdown sending.
 * Selection is always a subset of checkableDraftIds; highlights never enter it.
 */
import { codePointLength } from './projection.js';

export const MAX_BATCH_ANNOTATIONS = 50;
export const MAX_BATCH_BYTES = 32768;
export const MAX_BATCH_CODE_POINTS = 24000;

/** Unknown/false is unchecked only when the caller has explicitly unticked it. */
export function selectedDraftIds(view, checks) {
  const map = checks || {};
  return (view.sendableDraftIds || []).filter((id) => map[id] !== false);
}

export function selectionGuard(ids) {
  const n = Array.isArray(ids) ? ids.length : 0;
  if (n === 0) return '请先勾选至少 1 条可发草稿';
  if (n > MAX_BATCH_ANNOTATIONS) return '已选 ' + n + ' 条，单批最多 ' + MAX_BATCH_ANNOTATIONS + ' 条；请取消勾选后拆批';
  return '';
}

export function selectedHighlights(highlights, checks) {
  const map = checks || {};
  return (Array.isArray(highlights) ? highlights : []).filter((h) => h && map[h.id] === true);
}

export function msgBytes(text) {
  const s = String(text || '');
  return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : Buffer.byteLength(s);
}

/** A local-only representation of typing that was never turned into a draft. */
export function captureUnsentInputs(snapshot) {
  const s = snapshot || {};
  const rev = String(s.revisionSha256 || '');
  const out = [];
  const add = (source, body, extra) => {
    const text = String(body || '').trim();
    if (!text) return;
    out.push({ id: 'unsent-' + rev.slice(0, 12) + '-' + source + '-' + out.length, kind: 'input', source, body: text, revisionSha256: rev, fromVersion: rev.slice(0, 8), ...(extra || {}) });
  };
  add('note', s.generalNote, { label: '换版前本轮说明' });
  add('selection', s.selectionNote, { label: '换版前选段说明', excerpt: String(s.selectionExact || '').slice(0, 160) });
  add('document', s.docNoteBody, { label: '换版前整篇修改意见' });
  add('edit', s.editingBody, { label: '换版前正在编辑的意见' });
  return out;
}

export function browserStore() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

export function unsentStorageKey(sessionId, docId) {
  return 'dsh-artifact-workbench:md-unsent:' + String(sessionId || '') + ':' + String(docId || '');
}

export function readUnsent(storage, key) {
  try {
    const value = JSON.parse(storage.getItem(key) || '[]');
    return Array.isArray(value) ? value.filter((x) => x && typeof x.id === 'string' && typeof x.body === 'string').slice(0, 30) : [];
  } catch { return []; }
}

export function appendUnsent(storage, key, items) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return;
  try {
    const merged = readUnsent(storage, key);
    const ids = new Set(merged.map((x) => x.id));
    for (const item of list) if (item && !ids.has(item.id)) merged.push(item);
    storage.setItem(key, JSON.stringify(merged.slice(-30)));
  } catch { /* storage may be unavailable; callers keep the in-memory list */ }
}

export function dropUnsent(storage, key, ids) {
  const gone = new Set(Array.isArray(ids) ? ids : [ids]);
  try {
    const kept = readUnsent(storage, key).filter((x) => !gone.has(x.id));
    storage.setItem(key, JSON.stringify(kept));
  } catch { /* ignore */ }
}

export function oldVersionBody(body) { return '来自旧版：\n' + String(body || '').trim(); }
export function textStats(text) { return { bytes: msgBytes(text), codePoints: codePointLength(String(text || '')) }; }


/** Bottom bar only opens the send preview; the general note now lives inside that preview. */
export function renderBottomBar(h, ctx) {
  const { checkedCount, sendableCount, busy, writable, usable, requestSubmitDrafts, t } = ctx;
  const text = checkedCount
    ? ('已选 ' + checkedCount + ' / ' + sendableCount + ' 条待发修改意见')
    : (sendableCount ? ('有 ' + sendableCount + ' 条可发修改意见，勾选后预览') : '暂无待发修改意见');
  return h('div', { className: 'md-bottom', 'data-md-bottom': '' },
    h('span', { className: 'md-count', 'data-md-pending-count': String(checkedCount) }, text),
    h('button', {
      type: 'button', className: 'md-btn md-primary', 'data-md-action': 'submit',
      disabled: busy || !writable || !usable || checkedCount === 0,
      onClick: requestSubmitDrafts,
    }, busy ? t('sending') : ('发修改意见（' + checkedCount + '）')));
}

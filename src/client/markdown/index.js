/**
 * Gate 1a-4 Markdown client module (bundled to root client.js by esbuild).
 *
 * - registers a second document renderer for .md/.markdown with priority
 *   'builtin' (official Markdown remains the default candidate);
 * - renders only fixed elements from projection blocks/inlineRuns — no
 *   md.render(), no dangerouslySetInnerHTML, no arbitrary attrs;
 * - zero-mode selection annotation with DOM↔T code-point mapping, host
 *   sidebarRight fullscreen (z40) with self-managed Esc/focus return,
 *   immutable md-text-quote origins and ISession.beginSubmission/prompt.
 */
import { codePointLength, codePointSlice, utf16ToCodePoint, createOrigin } from './projection.js';
import { buildReviewMessage } from './review-message.js';
import { annotationScope, hasPromptAcceptance } from './review-state.js';
import { sliceBlocks, buildFragmentIndex } from './slices.js';
import { deriveReviewView, describeSignoffBlockers } from './review-view.js';
import { conversationPrompt, conversationSummary, highlightDigest, renderContextMenu } from './context-menu.js';
import { renderSidebar, renderSelectionBubble } from './sidebar.js';
import { renderConfirm } from './confirm.js';
import {
  selectedDraftIds, selectionGuard, selectedHighlights, captureUnsentInputs, readUnsent, appendUnsent,
  dropUnsent, unsentStorageKey, oldVersionBody, renderBottomBar, browserStore,
} from './send-flow.js';

const MD_NS = 'dsh-artifact-workbench-md';
const RENDERER_ID = 'dsh-artifact-workbench/md';
const STYLE_ID = 'dsh-artifact-workbench-md/style';



const TEXT = {
  loading: '正在载入 Markdown…',
  retry: '重试',
  toc: '目录',
  tocToggle: '收起目录',
  tocShow: '目录',
  sideToggle: '批注',
  sideHide: '收起批注',
  fullscreen: '沉浸阅读',
  exitFullscreen: '退出全屏',
  review: '批注',
  unavailable: '批注不可用，正文只读',
  outside: '工作区外：正文只读，不保存批注',
  save: '保存修改意见',
  cancel: '取消',
  approve: '签收此版（本地）',
  alreadyApproved: '✓ 当前版已签收',
  sending: '提交中…',
  saved: '已保存批注',
  submittedOk: '已受理（accepted）· 等待 Agent 处理结果',
  sendingUnknown: '发送结果待核实（unknown），不会自动重发',
  stale: '文件或批注已更新（409 stale），已重新读取，请重试',
  notWritable: '当前文档只读，不能保存批注',
  prevVersion: '文档已更新至新版；旧记录归入历史，未自动核销',
  approvalExpired: '文件已改版：旧签收已失效',
};

let h = null;
let styleInstalled = false;
let sidebarRightService = null;
let sessionsService = null;
let instanceCounter = 0;
let activeReaderId = null;
let markdownCss = '';

function installStyle() {
  if (typeof document === 'undefined') return function () {};
  const existing = document.getElementById(STYLE_ID);
  if (existing) { styleInstalled = true; return function () {}; }
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = markdownCss;
  document.head.appendChild(style);
  styleInstalled = true;
  return function () {
    styleInstalled = false;
    if (style.parentNode) style.parentNode.removeChild(style);
  };
}

function t(key) { return TEXT[key] || key; }

function apiUrl(path) {
  try { return new URL('api/dsh-artifact-workbench/' + path, document.baseURI).href; }
  catch { return 'api/dsh-artifact-workbench/' + path; }
}

function decodeFilePath(address) {
  if (typeof address !== 'string') return address;
  const prefix = 'dsh-resource://file/';
  if (address.indexOf(prefix) !== 0) return address;
  const rest = address.slice(prefix.length);
  const slash = rest.indexOf('/');
  if (slash < 0) return rest;
  const scope = rest.slice(0, slash);
  let tail = rest.slice(slash + 1);
  if (scope !== 'session') return tail;
  const second = tail.indexOf('/');
  if (second < 0) return tail;
  tail = tail.slice(second + 1);
  return tail.split('/').map(function (part) {
    try { return decodeURIComponent(part); } catch { return part; }
  }).join('/');
}

function sessionIdFromAddress(address) {
  if (typeof address !== 'string') return undefined;
  const marker = 'dsh-resource://file/session/';
  if (address.indexOf(marker) !== 0) return undefined;
  const rest = address.slice(marker.length);
  const slash = rest.indexOf('/');
  const raw = slash < 0 ? rest : rest.slice(0, slash);
  try { return decodeURIComponent(raw); } catch { return raw; }
}

function basename(path) {
  if (typeof path !== 'string' || !path) return '';
  const parts = path.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || path;
}

function jsonFetch(path, options) {
  const opts = Object.assign({ credentials: 'include' }, options || {});
  return fetch(apiUrl(path), opts).then(function (response) {
    return response.text().then(function (text) {
      let data;
      try { data = JSON.parse(text); } catch { data = { raw: String(text).slice(0, 2000) }; }
      return { status: response.status, ok: response.ok, data };
    });
  });
}

function apiError(result) {
  const data = (result && result.data) || {};
  const error = new Error(data.message || ('HTTP ' + (result && result.status)));
  error.status = result && result.status;
  error.code = data.code;
  error.currentGeneration = data.currentGeneration;
  error.currentRevisionSha256 = data.currentRevisionSha256;
  error.fallbackText = data.fallbackText;
  error.data = data;
  return error;
}

function postJson(path, body) {
  return jsonFetch(path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
}

function newOpId(prefix) {
  try { return prefix + '-' + crypto.randomUUID(); }
  catch { return prefix + '-' + Date.now() + '-' + Math.random().toString(16).slice(2); }
}

function isSafeHttpLink(href) {
  return typeof href === 'string' && /^https?:\/\//i.test(href);
}

function safeLink(href) {
  if (isSafeHttpLink(href)) return href;
  return null;
}

function renderObjectCard(object, imageInfo, sessionId) {
  const info = imageInfo || {};
  if (object.objectKind === 'image') {
    if (info.status === 'ready' && info.assetId) {
      const src = apiUrl('md/image?sessionId=' + encodeURIComponent(sessionId) + '&assetId=' + encodeURIComponent(info.assetId));
      return h('div', { className: 'md-object', 'data-md-object': 'image', 'data-status': 'ready', 'data-object-id': object.id, key: object.id },
        h('img', { src, alt: '本地图片', loading: 'lazy' }));
    }
    return h('div', { className: 'md-object', 'data-md-object': 'image', 'data-status': 'placeholder', 'data-object-id': object.id, 'data-reason': info.reason || 'placeholder', key: object.id },
      '图片占位（' + (info.reason || '不可用') + '）：' + String(object.source || ''));
  }
  if (object.objectKind === 'mermaid_fence') {
    return h('div', { className: 'md-object', 'data-md-object': 'mermaid_fence', 'data-status': 'placeholder', 'data-object-id': object.id, key: object.id },
      h('div', null, 'Mermaid 图占位 — Gate 1 仅安全展示源码，不渲染实图'),
      h('pre', { 'data-md-mermaid-source': '' }, String(object.content || '')));
  }
  return h('div', { className: 'md-object', 'data-md-object': 'unsupported', key: object.id }, '不支持的对象占位');
}

function createMarkdownModule(require, cssText = '') {
  const React = require('react');
  h = React.createElement;
  markdownCss = String(cssText || '');

  function MarkdownBody(props) {
    const tabInfo = props.useTabInfo ? props.useTabInfo() : null;
    const sidebarFullscreen = !!(tabInfo && tabInfo.sidebar && tabInfo.sidebar.fullscreen);
    const path = React.useMemo(function () { return decodeFilePath(props.resourceAddress); }, [props.resourceAddress]);
    const sessionId = props.sessionId || sessionIdFromAddress(props.resourceAddress);
    const content = props.content;
    const contentRevision = content && content.kind === 'renderer' ? content.revision : 0;
    const instanceId = React.useMemo(function () { instanceCounter += 1; return 'md' + instanceCounter; }, []);
    const rootRef = React.useRef(null);
    const contentRef = React.useRef(null);
    const composingRef = React.useRef(false);
    const wasFullscreenRef = React.useRef(false);
    const fullscreenReturnRef = React.useRef(null);
    const seqRef = React.useRef(0);
    const stateRef = React.useRef(null);
    const fragmentIndexRef = React.useRef({});

    const stateHook = React.useState({ phase: 'loading', data: null, error: null });
    const state = stateHook[0]; const setState = stateHook[1];
    stateRef.current = state;
    const selectionHook = React.useState(null);
    const selection = selectionHook[0]; const setSelection = selectionHook[1];
    const selectionNoteHook = React.useState('');
    const selectionNote = selectionNoteHook[0]; const setSelectionNote = selectionNoteHook[1];
    const generalNoteHook = React.useState('');
    const generalNote = generalNoteHook[0]; const setGeneralNote = generalNoteHook[1];
    const tocOpenHook = React.useState(false);
    const tocOpen = tocOpenHook[0]; const setTocOpen = tocOpenHook[1];
    const busyHook = React.useState(false);
    const busy = busyHook[0]; const setBusy = busyHook[1];
    const busyRef = React.useRef(false);
    function beginBusy() { if (busyRef.current) return false; busyRef.current = true; setBusy(true); return true; }
    function endBusy() { busyRef.current = false; setBusy(false); }
    const toastHook = React.useState('');
    const toast = toastHook[0]; const setToast = toastHook[1];
    const toastTimer = React.useRef(null);
    const contextHook = React.useState(null);
    const contextMenu = contextHook[0]; const setContextMenu = contextHook[1];
    const contextSeqRef = React.useRef(0);
    const editingHook = React.useState(null);
    const editingId = editingHook[0]; const setEditingId = editingHook[1];
    const editBodyHook = React.useState('');
    const editBody = editBodyHook[0]; const setEditBody = editBodyHook[1];
    const confirmHook = React.useState(null);
    const confirmState = confirmHook[0]; const setConfirmState = confirmHook[1];
    const infoHook = React.useState(false);
    const infoOpen = infoHook[0]; const setInfoOpen = infoHook[1];
    const hoverHook = React.useState(null);
    const hoverId = hoverHook[0]; const setHoverId = hoverHook[1];
    const docNoteOpenHook = React.useState(false);
    const docNoteOpen = docNoteOpenHook[0]; const setDocNoteOpen = docNoteOpenHook[1];
    const docNoteBodyHook = React.useState('');
    const docNoteBody = docNoteBodyHook[0]; const setDocNoteBody = docNoteBodyHook[1];
    const sideOpenHook = React.useState(false);
    const sideOpen = sideOpenHook[0]; const setSideOpen = sideOpenHook[1];
    const viewTabHook = React.useState('current');
    const viewTab = viewTabHook[0]; const setViewTab = viewTabHook[1];
    const draftChecksHook = React.useState({});
    const draftChecks = draftChecksHook[0]; const setDraftChecks = draftChecksHook[1];
    const highlightChecksHook = React.useState({});
    const highlightChecks = highlightChecksHook[0]; const setHighlightChecks = highlightChecksHook[1];
    const carryoverHook = React.useState([]);
    const carryover = carryoverHook[0]; const setCarryover = carryoverHook[1];
    const reselectHook = React.useState('');
    const reselectBody = reselectHook[0]; const setReselectBody = reselectHook[1];
    const latestTextRef = React.useRef({});
    latestTextRef.current = { generalNote, selectionNote, docNoteBody, editBody, selection };

    function flash(message) {
      setToast(message || '');
      if (toastTimer.current) clearTimeout(toastTimer.current);
      if (message) toastTimer.current = setTimeout(function () { setToast(''); }, 6000);
    }

    const loadDocument = React.useCallback(function () {
      if (!path || !sessionId) return Promise.resolve();
      const seq = ++seqRef.current;
      const query = 'md/document?sessionId=' + encodeURIComponent(sessionId) + '&path=' + encodeURIComponent(path);
      return jsonFetch(query).then(function (result) {
        if (seq !== seqRef.current) return;
        if (!result.ok) {
          const error = apiError(result);
          setState({ phase: 'error', data: null, error: { message: error.message, code: error.code, fallbackText: error.fallbackText || '' } });
          if (content && typeof content.failed === 'function') content.failed();
          return;
        }
        const data = result.data;
        const previous = stateRef.current && stateRef.current.data;
        const previousDoc = previous && previous.document;
        const sameDoc = !!(previousDoc && previousDoc.sessionId === data.document.sessionId && previousDoc.docId === data.document.docId);
        const changed = !previousDoc || !sameDoc || previousDoc.revisionSha256 !== data.document.revisionSha256;
        const store = browserStore();
        setState({ phase: 'ok', data, error: null });
        activeReaderId = instanceId;
        if (content && typeof content.loaded === 'function') content.loaded(data.document.revisionSha256);
        if (changed) {
          if (previousDoc) {
            const captured = captureUnsentInputs({
              revisionSha256: previousDoc.revisionSha256,
              generalNote: latestTextRef.current.generalNote,
              selectionNote: latestTextRef.current.selectionNote,
              selectionExact: latestTextRef.current.selection && latestTextRef.current.selection.exact,
              docNoteBody: latestTextRef.current.docNoteBody,
              editingBody: latestTextRef.current.editBody,
            });
            if (captured.length) {
              if (store) appendUnsent(store, unsentStorageKey(previousDoc.sessionId, previousDoc.docId), captured);
              if (sameDoc) setCarryover(function (prev) {
                const ids = new Set(prev.map(function (item) { return item.id; }));
                return prev.concat(captured.filter(function (item) { return !ids.has(item.id); }));
              });
            }
          }
          if (store) {
            const key = unsentStorageKey(data.document.sessionId, data.document.docId);
            if (!sameDoc) setCarryover(readUnsent(store, key));
            else if (!previousDoc) setCarryover(readUnsent(store, key));
          } else if (!sameDoc) setCarryover([]);
          contextSeqRef.current += 1;
          setSelection(null);
          setSelectionNote('');
          setGeneralNote('');
          setDocNoteOpen(false);
          setDocNoteBody('');
          setEditBody('');
          setEditingId(null);
          setContextMenu(null);
          setConfirmState(null);
          setDraftChecks({});
          setHighlightChecks({});
          setViewTab('current');
          setReselectBody('');
          if (previousDoc && previousDoc.revisionSha256 !== data.document.revisionSha256) flash(t('prevVersion'));
        } else if (previous && previous.approval && !data.approval) {
          flash(t('approvalExpired'));
        }
      }).catch(function (error) {
        if (seq !== seqRef.current) return;
        setState({ phase: 'error', data: null, error: { message: String(error && error.message || error), code: 'network' } });
        if (content && typeof content.failed === 'function') content.failed();
      });
    }, [path, sessionId, contentRevision]);

    React.useEffect(function () { void loadDocument(); }, [loadDocument]);
    React.useEffect(function () { return function () { if (toastTimer.current) clearTimeout(toastTimer.current); }; }, []);
    React.useEffect(function () {
      function onCompStart() { composingRef.current = true; }
      function onCompEnd() { composingRef.current = false; }
      document.addEventListener('compositionstart', onCompStart, true);
      document.addEventListener('compositionend', onCompEnd, true);
      return function () {
        document.removeEventListener('compositionstart', onCompStart, true);
        document.removeEventListener('compositionend', onCompEnd, true);
      };
    }, []);

    // Host sidebar fullscreen (z40): remember trigger, restore focus on exit.
    React.useEffect(function () {
      if (wasFullscreenRef.current && !sidebarFullscreen) {
        const el = fullscreenReturnRef.current;
        if (el && document.contains(el) && typeof el.focus === 'function') el.focus();
      }
      wasFullscreenRef.current = sidebarFullscreen;
    }, [sidebarFullscreen]);

    React.useEffect(function () {
      function onKeyDown(event) {
        if (event.isComposing || composingRef.current) return;
        if (activeReaderId !== instanceId) return;
        if (event.key === 'Escape') {
          if (confirmState) { event.preventDefault(); event.stopPropagation(); setConfirmState(null); return; }
          if (contextMenu) { event.preventDefault(); event.stopPropagation(); contextSeqRef.current += 1; setContextMenu(null); return; }
          if (selection) { event.preventDefault(); event.stopPropagation(); setSelection(null); setSelectionNote(''); return; }
          if (editingId) { event.preventDefault(); event.stopPropagation(); setEditingId(null); setEditBody(''); return; }
          if (tocOpen) { event.preventDefault(); event.stopPropagation(); setTocOpen(false); return; }
          if (sideOpen) { event.preventDefault(); event.stopPropagation(); setSideOpen(false); return; }
          if (sidebarFullscreen) {
            event.preventDefault(); event.stopPropagation();
            if (sidebarRightService && typeof sidebarRightService.exitFullscreen === 'function') sidebarRightService.exitFullscreen();
          }
          return;
        }
        if (((event.metaKey || event.ctrlKey) && event.shiftKey && (event.key === 'm' || event.key === 'M')) || event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          const sel = window.getSelection();
          const root = contentRef.current;
          if (!sel || sel.rangeCount !== 1 || !root) return;
          const range = sel.getRangeAt(0);
          if (range.collapsed || !root.contains(range.startContainer) || !root.contains(range.endContainer)) return;
          event.preventDefault(); event.stopPropagation();
          const rect = range.getBoundingClientRect();
          openContextFromRange(range, rect.right, rect.bottom, 'keyboard');
        }
      }
      document.addEventListener('keydown', onKeyDown, true);
      return function () { document.removeEventListener('keydown', onKeyDown, true); };
    }, [confirmState, contextMenu, selection, editingId, sidebarFullscreen, instanceId, tocOpen, sideOpen]);

    React.useEffect(function () {
      if (!contextMenu) return undefined;
      function onPointerDown(event) {
        const target = event.target;
        const inMenu = target && target.closest && target.closest('[data-md-context-menu]');
        if (!inMenu) {
          contextSeqRef.current += 1;
          setContextMenu(null);
        }
      }
      document.addEventListener('pointerdown', onPointerDown, true);
      return function () { document.removeEventListener('pointerdown', onPointerDown, true); };
    }, [contextMenu]);

    React.useEffect(function () {
      const root = rootRef.current;
      if (!root) return;
      const entries = fragmentIndexRef.current[hoverId];
      const wanted = new Set();
      if (hoverId && entries) for (const f of entries.fragments) wanted.add(f.blockId + ':' + f.segmentIndex);
      const els = Array.from(root.querySelectorAll('[data-md-fragment]'));
      for (const el of els) {
        const key = el.getAttribute('data-md-fragment');
        if (wanted.has(key)) { el.setAttribute('data-md-hover', '1'); el.setAttribute('data-md-hover-id', String(hoverId)); }
        else { el.removeAttribute('data-md-hover'); el.removeAttribute('data-md-hover-id'); }
      }
    }, [hoverId, state]);

    React.useEffect(function () {
      function invalidate() { contextSeqRef.current += 1; setContextMenu(null); setHoverId(null); }
      function onVisibility() { if (document.visibilityState === 'hidden') invalidate(); }
      window.addEventListener('blur', invalidate);
      document.addEventListener('visibilitychange', onVisibility);
      return function () { window.removeEventListener('blur', invalidate); document.removeEventListener('visibilitychange', onVisibility); };
    }, []);

    function enterFullscreen() {
      fullscreenReturnRef.current = document.activeElement;
      if (sidebarRightService && typeof sidebarRightService.enterFullscreen === 'function') sidebarRightService.enterFullscreen();
    }
    function exitFullscreen() {
      if (sidebarRightService && typeof sidebarRightService.exitFullscreen === 'function') sidebarRightService.exitFullscreen();
    }

    const blockMap = React.useMemo(function () {
      const map = {};
      if (state.phase === 'ok') for (const block of state.data.projection.blocks) map[block.blockId] = block;
      return map;
    }, [state]);

    const highlightsByBlock = React.useMemo(function () {
      const map = {};
      if (state.phase !== 'ok') return map;
      const view = deriveReviewView(state.data);
      for (const annotation of view.currentDrafts.concat(view.currentSent)) {
        const location = annotation.location && annotation.location.state;
        if (!annotation.origin || !Array.isArray(annotation.origin.segments)) continue;
        if (location !== 'bound') continue;
        if (annotationScope(annotation) !== 'quote') continue;
        for (const segment of annotation.origin.segments) {
          (map[segment.blockId] || (map[segment.blockId] = [])).push({
            start: segment.start, end: segment.end, id: annotation.id, location, kind: 'comment',
          });
        }
      }
      for (const highlight of view.currentHighlights) {
        const location = highlight.location && highlight.location.state;
        if (!highlight.origin || !Array.isArray(highlight.origin.segments)) continue;
        if (location !== 'bound') continue;
        for (const segment of highlight.origin.segments) {
          (map[segment.blockId] || (map[segment.blockId] = [])).push({
            start: segment.start, end: segment.end, id: highlight.id, location, kind: 'highlight',
          });
        }
      }
      return map;
    }, [state]);

    function isDecorNode(node) {
      const el = node && node.nodeType === 1 ? node : node && node.parentElement;
      return !!(el && el.closest && el.closest('[data-md-decor="1"]'));
    }

    function contentTextNodes(blockEl) {
      const out = [];
      const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT, {
        acceptNode: function (node) {
          const parent = node.parentElement;
          if (parent && parent.closest && parent.closest('[data-md-decor="1"]')) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      let n;
      while ((n = walker.nextNode())) out.push(n);
      return out;
    }

    function blockElementOf(node) {
      if (!node) return null;
      const el = node.nodeType === 1 ? node : node.parentElement;
      return el && el.closest ? el.closest('[data-md-block]') : null;
    }

    // A6/A8-safe DOM → T mapping: text nodes use the cached content-node walk
    // (decor subtrees are rejected; offsets are validated against surrogate
    // pairs); element endpoints count the ACTUAL content code points before
    // the boundary (Range.cloneContents then strip decor) — fixing R8 where
    // the old code took the first descendant's start instead of the offset sum.
    function pointToGlobal(node, offset) {
      if (!node || !contentRef.current) return null;
      if (isDecorNode(node)) return null;
      const blockEl = blockElementOf(node);
      if (!blockEl || !contentRef.current.contains(blockEl)) return null;
      const block = blockMap[blockEl.getAttribute('data-md-block')];
      if (!block) return null;
      if (node.nodeType === 3) {
        const value = node.nodeValue || '';
        if (!Number.isInteger(offset) || offset < 0 || offset > value.length) return null;
        if (offset > 0 && offset < value.length) {
          const before = value.charCodeAt(offset - 1), after = value.charCodeAt(offset);
          if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) return null;
        }
        const nodes = contentTextNodes(blockEl);
        let cp = 0;
        for (const textNode of nodes) {
          if (textNode === node) return block.tStart + cp + utf16ToCodePoint(value, offset);
          cp += codePointLength(textNode.nodeValue || '');
        }
        return null;
      }
      if (node.nodeType === 1) {
        if (!(node === blockEl || blockEl.contains(node))) return null;
        if (!Number.isInteger(offset) || offset < 0 || offset > node.childNodes.length) return null;
        try {
          const before = document.createRange();
          before.setStart(blockEl, 0);
          before.setEnd(node, offset);
          const frag = before.cloneContents();
          if (frag.querySelectorAll) frag.querySelectorAll('[data-md-decor="1"]').forEach(function (el) { if (el.parentNode) el.parentNode.removeChild(el); });
          return block.tStart + codePointLength(frag.textContent || '');
        } catch (error) { return null; }
      }
      return null;
    }

    function openContextFromRange(range, clientX, clientY, source) {
      if (composingRef.current) return;
      const live = stateRef.current;
      if (!live || live.phase !== 'ok' || !live.data) return;
      const root = contentRef.current;
      if (!root || !root.contains(range.startContainer) || !root.contains(range.endContainer)) return;
      const start = pointToGlobal(range.startContainer, range.startOffset);
      const end = pointToGlobal(range.endContainer, range.endOffset);
      if (start === null || end === null || end <= start) return;
      const projection = live.data.projection;
      let exact;
      try { exact = codePointSlice(projection.T, start, end); } catch (error) { return; }
      if (!exact) return;
      const doc = live.data.document;
      const writable = !!(doc.writeAllowed && (live.data.annotationsState === 'available' || live.data.annotationsState === 'empty'));
      const ticket = ++contextSeqRef.current;
      const frozen = {
        ticket, instanceId, sessionId, source,
        docId: doc.docId, revisionSha256: doc.revisionSha256, generation: live.data.generation,
        highlightGeneration: live.data.highlightGeneration, workspaceRelPath: doc.workspaceRelPath,
        start, end, exact, x: clientX, y: clientY, writable,
      };
      setContextMenu({ ...frozen, canAnchor: false, anchorError: null, origin: null });
      createOrigin(projection, { docId: doc.docId, workspaceRelPath: doc.workspaceRelPath, start, end })
        .then(function (origin) {
          if (contextSeqRef.current !== ticket) return;
          setContextMenu(function (prev) { return prev && prev.ticket === ticket ? { ...prev, canAnchor: true, origin } : prev; });
        })
        .catch(function (error) {
          if (contextSeqRef.current !== ticket) return;
          setContextMenu(function (prev) { return prev && prev.ticket === ticket ? { ...prev, canAnchor: false, anchorError: error && (error.code || error.message) || 'invalid' } : prev; });
        });
    }

    function badgeElFromTarget(target) {
      if (!target || !target.closest) return null;
      const direct = target.closest('.md-badge-num[data-md-badge-ids]');
      if (direct) return direct;
      const wrap = target.closest('.md-tail-badges');
      return wrap ? wrap.querySelector('.md-badge-num[data-md-badge-ids]') : null;
    }

    // D-06: a badge is "adjacent" only when it sits next to the selected lines
    // in the same block (same-line vertical overlap, horizontal gap ≤ 40px).
    function badgeNearSelection(badge, range) {
      const root = contentRef.current;
      if (!root || !root.contains(badge) || range.collapsed) return false;
      try {
        const block = badge.closest('[data-md-block]');
        const endBlock = blockElementOf(range.endContainer);
        const startBlock = blockElementOf(range.startContainer);
        if (!block || (block !== endBlock && block !== startBlock)) return false;
        const br = badge.getBoundingClientRect();
        const rects = range.getClientRects();
        for (let i = 0; i < rects.length; i += 1) {
          const r = rects[i];
          if (r.width <= 0 || r.height <= 0) continue;
          const vOverlap = Math.min(br.bottom, r.bottom) - Math.max(br.top, r.top);
          const hGap = Math.max(br.left - r.right, r.left - br.right, 0);
          if (vOverlap >= -6 && hGap <= 40) return true;
        }
      } catch (error) { return false; }
      return false;
    }

    function onReaderContextMenu(event) {
      activeReaderId = instanceId;
      if (composingRef.current) return;
      const live = stateRef.current;
      if (!live || live.phase !== 'ok' || !live.data) return;
      const root = contentRef.current;
      if (!root) return;
      let target = event.target;
      if (target && target.nodeType === 3) target = target.parentElement;
      if (!target || !root.contains(target)) return;
      const badgeEl = badgeElFromTarget(target);
      if (!badgeEl && target.closest('a, button, input, textarea, select, option, [data-md-decor="1"], [data-md-object], .md-object, .md-code-tools, .md-toc, .md-bubble, .md-ctx-menu, .md-confirm, .md-side, .md-top, .md-bottom, .md-banner')) return;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount !== 1) return;
      const range = sel.getRangeAt(0);
      if (range.collapsed) return;
      if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return;
      const onBadge = !!(badgeEl && badgeNearSelection(badgeEl, range));
      if (badgeEl && !onBadge) return;
      let hit = onBadge;
      if (!onBadge) {
        // A7/D-02: right-click must land on one of the selected text lines
        // (now with a ±6px tolerance, so edge clicks are not dropped).
        try {
          const rects = range.getClientRects();
          for (let i = 0; i < rects.length; i += 1) {
            const r = rects[i];
            if (r.width <= 0 || r.height <= 0) continue;
            if (event.clientX >= r.left - 6 && event.clientX <= r.right + 6 && event.clientY >= r.top - 6 && event.clientY <= r.bottom + 6) { hit = true; break; }
          }
        } catch (error) { hit = false; }
      }
      if (!hit) return;
      event.preventDefault();
      event.stopPropagation();
      openContextFromRange(range, event.clientX, event.clientY, 'mouse');
    }

    function closeContext() { contextSeqRef.current += 1; setContextMenu(null); }

    async function copyFromContext() {
      const c = contextMenu;
      if (!c) return;
      closeContext();
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') { flash('当前环境不支持写入剪贴板，请手动复制'); return; }
      try { await navigator.clipboard.writeText(c.exact); flash('已复制'); }
      catch (error) { flash('复制失败，请手动复制'); }
    }

    async function copyCodeBlock(block) {
      if (!block || !navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') { flash('当前环境不支持写入剪贴板，请手动复制'); return; }
      try { await navigator.clipboard.writeText(block.text); flash('已复制代码'); }
      catch (error) { flash('复制失败，请手动复制'); }
    }

    function offerConversation(text, summary) {
      const actions = props.inputActions;
      let inserted = false;
      try {
        inserted = !!(actions && typeof actions.insertQuote === 'function' && actions.insertQuote(text, summary));
      } catch (error) { inserted = false; }
      if (inserted) { flash('已填入输入框，尚未发送'); return true; }
      setConfirmState({
        kind: 'insert-fallback', title: '请手动复制这段引文',
        message: '没有改动你的输入框或剪贴板。请复制后手动粘贴到当前会话输入框。', text,
      });
      return false;
    }

    function joinFromContext(template) {
      const c = contextMenu;
      if (!c || !c.canAnchor || busy) return;
      const live = stateRef.current;
      if (!live || live.phase !== 'ok' || !live.data || live.data.document.revisionSha256 !== c.revisionSha256) {
        closeContext(); flash(t('stale')); return;
      }
      closeContext();
      const fileName = basename(path);
      offerConversation(conversationPrompt(c.exact, fileName, template), conversationSummary(fileName, template, c.exact));
    }

    function openHighlightPreview() {
      if (busy) return;
      const v = currentView();
      const list = selectedHighlights(v.currentHighlights, highlightChecks);
      if (!list.length) { flash('请先在侧栏勾选要整理的重点'); return; }
      setConfirmState({ kind: 'highlight-preview', ids: list.map(function (h) { return h.id; }) });
    }

    function joinHighlightsConfirm(conf) {
      setConfirmState(null);
      const v = currentView();
      const picked = new Set(conf.ids || []);
      const list = v.currentHighlights.filter(function (h) { return picked.has(h.id); });
      if (!list.length) { flash('这些重点已不可用，请重新勾选'); return; }
      const fileName = basename(path);
      const summary = { label: '重点整理 · ' + fileName, title: fileName, detail: '已选 ' + list.length + ' 条', body: list.map(function (h) { return h.origin ? h.origin.exact : ''; }).join('\n') };
      offerConversation(highlightDigest(list, fileName), summary);
    }

    async function copyInsertFallback() {
      const conf = confirmState;
      if (!conf || conf.kind !== 'insert-fallback') return;
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') { flash('当前环境不支持写入剪贴板，请手动选择上方文字复制'); return; }
      try { await navigator.clipboard.writeText(conf.text); setConfirmState(null); flash('已复制'); }
      catch (error) { flash('复制失败，请手动选择上方文字复制'); }
    }

    function openContextFromExplicitSelection() {
      activeReaderId = instanceId;
      const root = contentRef.current;
      const sel = window.getSelection();
      if (!root || !sel || sel.rangeCount !== 1) { flash('请先在正文选中至少 2 个可见字符'); return; }
      const range = sel.getRangeAt(0);
      if (range.collapsed || !root.contains(range.startContainer) || !root.contains(range.endContainer)) { flash('请先在正文选中至少 2 个可见字符'); return; }
      const rect = range.getBoundingClientRect();
      openContextFromRange(range, rect.right, rect.bottom, 'explicit');
    }

    function annotateFromContext() {
      const c = contextMenu;
      if (!c || !c.writable || !c.canAnchor || busy) return;
      closeContext();
      setSelection({ start: c.start, end: c.end, exact: c.exact, rect: { left: c.x, top: c.y, bottom: c.y, right: c.x }, source: 'context' });
      setSelectionNote(reselectBody || '');
      setReselectBody('');
    }

    async function highlightFromContext() {
      const c = contextMenu;
      if (!c || !c.writable || !c.canAnchor || busy) return;
      closeContext();
      if (!beginBusy()) return;
      try {
        const result = await postJson('md/highlights', {
          sessionId, path, op: 'create', opId: newOpId('hl'),
          baseRevisionSha256: c.revisionSha256, baseGeneration: c.highlightGeneration,
          start: c.start, end: c.end, exact: c.exact,
        });
        if (!result.ok) {
          const error = apiError(result);
          flash(error.code === 'stale' ? t('stale') : ('高亮失败：' + error.message));
          return;
        }
        flash('已记重点（不会随修改意见发送）');
        await loadDocument();
      } catch (error) { flash('高亮失败：' + (error && error.message || error)); }
      finally { endBusy(); }
    }

    async function cancelHighlight(highlight) {
      if (busy || !state.data || !highlight) return;
      if (!beginBusy()) return;
      try {
        const result = await postJson('md/highlights', {
          sessionId, path, op: 'delete', opId: newOpId('hl-del'), id: highlight.id,
          expectedVersion: highlight.version, baseRevisionSha256: state.data.document.revisionSha256,
          baseGeneration: state.data.highlightGeneration,
        });
        if (!result.ok) { const error = apiError(result); flash(error.code === 'stale' ? t('stale') : ('取消标注失败：' + error.message)); return; }
        flash('已取消标注');
        await loadDocument();
      } catch (error) { flash('取消标注失败：' + (error && error.message || error)); }
      finally { endBusy(); }
    }

    function clearBrowserSelection() {
      try { window.getSelection().removeAllRanges(); } catch (error) { /* ignore */ }
    }

    async function saveSelectionAnnotation() {
      if (busy || !selection || !state.data) return;
      const doc = state.data.document;
      const note = selectionNote.trim();
      if (!note) { flash('请填写批注内容'); return; }
      if (!beginBusy()) return;
      try {
        const result = await postJson('md/annotations', {
          sessionId, path, op: 'create', opId: newOpId('op'),
          baseRevisionSha256: doc.revisionSha256, baseGeneration: state.data.generation,
          start: selection.start, end: selection.end, exact: selection.exact,
          body: note, author: { id: 'local', name: '我' },
        });
        if (!result.ok) {
          const error = apiError(result);
          flash(error.code === 'stale' ? t('stale') : ('保存失败：' + error.message));
          if (error.code === 'stale') await loadDocument();
          return;
        }
        setSelection(null);
        setSelectionNote('');
        clearBrowserSelection();
        flash(t('saved'));
        await loadDocument();
      } catch (error) { flash('保存失败：' + (error && error.message || error)); }
      finally { endBusy(); }
    }

    function currentView() {
      const live = stateRef.current;
      const data = live && live.data;
      if (!data) return null;
      return deriveReviewView(data, { carryover });
    }

    function newBatchId() {
      try { return 'b_' + crypto.randomUUID().replace(/-/g, ''); }
      catch (error) { return 'b_' + Date.now().toString(16).padStart(12, '0') + Math.random().toString(16).slice(2).padEnd(20, '0').slice(0, 20); }
    }

    function toggleDraftCheck(id) {
      setDraftChecks(function (prev) {
        const next = Object.assign({}, prev);
        if (next[id] === false) delete next[id]; else next[id] = false;
        return next;
      });
      setConfirmState(function (prev) { return prev && prev.kind === 'send' ? Object.assign({}, prev, { batchId: newBatchId() }) : prev; });
    }

    function toggleHighlightCheck(id) {
      setHighlightChecks(function (prev) { return Object.assign({}, prev, { [id]: !prev[id] }); });
    }

    function requestAgain(annotation) {
      if (!annotation || busy) return;
      setConfirmState({
        kind: 'again', annotation, title: '再提一次',
        message: '将原摘录和意见保存为当前版的一条「整篇修改意见」草稿，并注明「来自旧版」。原记录、原批次和历史都不改动；确认后可在草稿里继续编辑。',
      });
    }

    async function doAgain(conf) {
      setConfirmState(null);
      if (busy || !state.data || !conf || !conf.annotation) return;
      if (!beginBusy()) return;
      try {
        const old = conf.annotation;
        const quote = old.origin ? old.origin.exact : '';
        const body = oldVersionBody((quote ? '原摘录：\n' + quote + '\n\n' : '') + (old.body || ''));
        const doc = state.data.document;
        const result = await postJson('md/annotations', {
          sessionId, path, op: 'create', opId: newOpId('op-again'), scope: 'document', body,
          baseRevisionSha256: doc.revisionSha256, baseGeneration: state.data.generation,
          author: { id: 'local', name: '我' },
        });
        if (!result.ok) { const error = apiError(result); flash(error.code === 'stale' ? t('stale') : ('再提一次失败：' + error.message)); if (error.code === 'stale') await loadDocument(); return; }
        flash('已新建当前版草稿（来自旧版）');
        await loadDocument();
      } catch (error) { flash('再提一次失败：' + (error && error.message || error)); }
      finally { endBusy(); }
    }

    async function copyAsDocumentDraft(body) {
      if (busy || !state.data) return;
      if (!beginBusy()) return;
      try {
        const doc = state.data.document;
        const result = await postJson('md/annotations', {
          sessionId, path, op: 'create', opId: newOpId('op-doc-copy'), scope: 'document', body: String(body || '').trim(),
          baseRevisionSha256: doc.revisionSha256, baseGeneration: state.data.generation,
          author: { id: 'local', name: '我' },
        });
        if (!result.ok) { const error = apiError(result); flash(error.code === 'stale' ? t('stale') : ('复制失败：' + error.message)); if (error.code === 'stale') await loadDocument(); return; }
        flash('已复制为整篇修改意见草稿');
        await loadDocument();
      } catch (error) { flash('复制失败：' + (error && error.message || error)); }
      finally { endBusy(); }
    }

    function discardCarryover(item) {
      setCarryover(function (prev) { return prev.filter(function (x) { return x.id !== item.id; }); });
      const store = browserStore();
      if (store) dropUnsent(store, unsentStorageKey(sessionId, state.data.document.docId), [item.id]);
    }

    function reselectItem(body) {
      setReselectBody(String(body || ''));
      setViewTab('current');
      flash('请在当前正文选中新位置，右键点「提修改」即可带回原意见文字');
    }

    function requestSubmitDrafts() {
      if (busy || state.phase !== 'ok' || !state.data) return;
      const data = state.data; const doc = data.document;
      if (!doc.writeAllowed) { flash(t('notWritable')); return; }
      const view = currentView();
      const ids = selectedDraftIds(view, draftChecks);
      if (ids.length === 0) { flash('请先勾选至少 1 条可发草稿'); return; }
      setConfirmState({
        kind: 'send', title: '发送前预览',
        batchId: newBatchId(),
        baseRevisionSha256: doc.revisionSha256, baseGeneration: data.generation,
      });
    }

    async function doSubmitDrafts(conf) {
      if (busy || state.phase !== 'ok' || !conf) return;
      const view = currentView();
      const annotationIds = selectedDraftIds(view, draftChecks);
      const guard = selectionGuard(annotationIds);
      if (guard) { flash(guard); return; }
      if (!beginBusy()) return;
      const note = generalNote.trim();
      try {
        const batch = await postJson('md/batches', {
          sessionId, path, batchId: conf.batchId,
          baseRevisionSha256: conf.baseRevisionSha256, baseGeneration: conf.baseGeneration,
          annotationIds, generalNote: note,
        });
        if (!batch.ok) {
          const error = apiError(batch);
          flash(error.code === 'stale' ? t('stale') : ('提交失败：' + error.message));
          if (error.code === 'stale') { setConfirmState(null); await loadDocument(); }
          return;
        }
        setConfirmState(null);
        const batchId = batch.data.batchId;
        const message = buildReviewMessage(batch.data.packet);
        if (!message.ok) { flash(message.error); return; }
        const dispatching = await postJson('md/receipts', { sessionId, path, batchId, type: 'dispatching' });
        if (!dispatching.ok) {
          flash('状态记录失败：' + (dispatching.data && dispatching.data.message || dispatching.status));
          return;
        }
        let promptResult;
        try { promptResult = await sendViaSession(sessionId, message.text); }
        catch (error) { promptResult = { ok: false, unknown: true, error: String(error && error.message || error) }; }
        const receiptType = promptResult.ok ? 'accepted' : (promptResult.unknown ? 'unknown' : 'failed');
        const receipt = await postJson('md/receipts', {
          sessionId, path, batchId, type: receiptType, requestId: promptResult.requestId || '',
          message: promptResult.ok ? '' : String(promptResult.error || 'prompt failed').slice(0, 400),
        });
        if (!receipt.ok) { flash('回执记录失败：发送状态：' + receiptType); await loadDocument(); return; }
        if (promptResult.ok) {
          flash(t('submittedOk'));
          setGeneralNote(function (prev) { return prev.trim() === note ? '' : prev; });
          setDraftChecks({});
        } else if (promptResult.unknown) flash(t('sendingUnknown'));
        else flash('发送失败：' + String(promptResult.error || ''));
        await loadDocument();
      } catch (error) {
        flash('提交失败：' + (error && error.message || error));
      } finally { endBusy(); }
    }

    function requestApprove() {
      if (busy || state.phase !== 'ok' || !state.data) return;
      const data = state.data; const doc = data.document;
      if (!doc.writeAllowed) { flash(t('notWritable')); return; }
      const view = currentView();
      if (!view) return;
      const lines = describeSignoffBlockers(view);
      if (lines.length > 0) {
        setConfirmState({
          kind: 'approve-blocked', title: '现在还不能签收此版', message: '请先处理以下阻断项：',
          lines, hiddenDetails: view.hiddenBlocking.map(function (a) { return String(a.body || '').slice(0, 200); }),
        });
        return;
      }
      const open = view.review.counts.openSubmittedBlocking || 0;
      setConfirmState({
        kind: 'approve', title: '签收当前版本（本地）',
        message: '只在本机留下当前版本的签收记录，不发送消息，也不会自动核销、隐藏或改写任何意见。' +
          (open ? ` 当前版仍有 ${open} 条已发意见；本次只签收当前文本，不把它们标为已处理。` : ''),
        acknowledge: open > 0,
      });
    }

    async function doApprove(acknowledge) {
      setConfirmState(null);
      if (busy || state.phase !== 'ok' || !state.data) return;
      if (!beginBusy()) return;
      try {
        const data = state.data;
        const result = await postJson('md/annotations', {
          sessionId, path, op: 'approve', opId: newOpId('op-approve'),
          baseRevisionSha256: data.document.revisionSha256, baseGeneration: data.generation,
          acknowledgeOpenSubmitted: acknowledge === true, author: { id: 'local', name: '我' },
        });
        if (!result.ok) {
          const error = apiError(result);
          if (error.code === 'open-submitted-confirmation-required') {
            setConfirmState({ kind: 'approve-open', title: '仍有已发意见', message: error.message || '仍有已发意见，请确认本次仅签收当前文本。', acknowledge: true });
          } else flash(error.code === 'stale' ? t('stale') : ('定稿失败：' + error.message));
          if (error.code === 'stale') await loadDocument();
          return;
        }
        flash('已签收当前版本（本地）');
        await loadDocument();
      } catch (error) { flash('定稿失败：' + (error && error.message || error)); }
      finally { endBusy(); }
    }

    function startEdit(annotation) {
      if (!annotation || annotation.businessStatus !== 'draft') return;
      setEditingId(annotation.id); setEditBody(annotation.body || '');
    }

    async function saveEdit(annotation) {
      const body = editBody.trim();
      if (!body) { flash('请填写批注内容'); return; }
      if (busy || !state.data || !annotation) return;
      if (!beginBusy()) return;
      try {
        const result = await postJson('md/annotations', {
          sessionId, path, op: 'update', opId: newOpId('op-edit'), id: annotation.id, expectedVersion: annotation.version,
          baseRevisionSha256: state.data.document.revisionSha256, baseGeneration: state.data.generation, body,
        });
        if (!result.ok) { const error = apiError(result); flash(error.code === 'stale' ? t('stale') : ('保存失败：' + error.message)); if (error.code === 'stale') await loadDocument(); return; }
        setEditingId(null); setEditBody(''); flash('已保存修改'); await loadDocument();
      } catch (error) { flash('保存失败：' + (error && error.message || error)); }
      finally { endBusy(); }
    }

    function requestDelete(annotation) {
      if (busy || !annotation) return;
      if (annotation.businessStatus === 'draft' || annotation.businessStatus === 'resolved') { void doDelete(annotation, null); return; }
      setConfirmState({
        kind: 'delete', annotation, title: '移除这条已发意见？',
        message: '仅隐藏会保留留痕并继续阻断签收，且不再出现在常规列表；「放弃并移除」才会结束阻断。历史批次与回执不会被改写。',
      });
    }

    async function doDelete(annotation, disposition) {
      setConfirmState(null);
      if (busy || !state.data || !annotation) return;
      if (!beginBusy()) return;
      try {
        const payload = {
          sessionId, path, op: 'delete', opId: newOpId('op-del'), id: annotation.id, expectedVersion: annotation.version,
          baseRevisionSha256: state.data.document.revisionSha256, baseGeneration: state.data.generation,
          author: { id: 'local', name: '我' },
        };
        if (disposition) payload.disposition = disposition;
        const result = await postJson('md/annotations', payload);
        if (!result.ok) { const error = apiError(result); flash(error.code === 'stale' ? t('stale') : ('移除失败：' + error.message)); if (error.code === 'stale') await loadDocument(); return; }
        flash(disposition === 'dismissed' ? '已放弃并移除' : '已移除'); await loadDocument();
      } catch (error) { flash('移除失败：' + (error && error.message || error)); }
      finally { endBusy(); }
    }

    async function resolveOne(annotation) {
      if (busy || !state.data || !annotation) return;
      if (!beginBusy()) return;
      try {
        const result = await postJson('md/annotations', {
          sessionId, path, op: 'resolve', opId: newOpId('op-resolve'), id: annotation.id,
          expectedVersion: annotation.version, baseRevisionSha256: state.data.document.revisionSha256,
          baseGeneration: state.data.generation, author: { id: 'local', name: '我' },
        });
        if (!result.ok) { const error = apiError(result); flash(error.code === 'stale' ? t('stale') : ('标记失败：' + error.message)); if (error.code === 'stale') await loadDocument(); return; }
        flash('已标记为已处理'); await loadDocument();
      } catch (error) { flash('标记失败：' + (error && error.message || error)); }
      finally { endBusy(); }
    }

    async function saveDocumentNote() {
      const body = docNoteBody.trim();
      if (!body) { flash('请填写整篇修改意见内容'); return; }
      if (busy || !state.data) return;
      if (!beginBusy()) return;
      try {
        const data = state.data;
        const result = await postJson('md/annotations', {
          sessionId, path, op: 'create', opId: newOpId('op-docnote'), scope: 'document', body,
          baseRevisionSha256: data.document.revisionSha256, baseGeneration: data.generation,
          author: { id: 'local', name: '我' },
        });
        if (!result.ok) { const error = apiError(result); flash(error.code === 'stale' ? t('stale') : ('保存失败：' + error.message)); if (error.code === 'stale') await loadDocument(); return; }
        setDocNoteOpen(false); setDocNoteBody(''); flash('已保存整篇修改意见'); await loadDocument();
      } catch (error) { flash('保存失败：' + (error && error.message || error)); }
      finally { endBusy(); }
    }

    function sendViaSession(targetSessionId, text) {
      if (!sessionsService || typeof sessionsService.using !== 'function') {
        return Promise.resolve({ ok: false, unknown: false, error: 'sessions service unavailable' });
      }
      return sessionsService.using(targetSessionId, { source: 'gateway' }, async function (ref) {
        await ref.ready;
        const session = ref.binding.session;
        let acceptedByCallback = false;
        const handle = session.beginSubmission({
          mode: 'queue', text, attachments: [],
          onAccept: function () { acceptedByCallback = true; },
          onRetire: function () { /* receipt is correlated by requestId and sidecar batch state */ },
        });
        let result;
        try {
          result = await session.prompt([{ type: 'text', text }], 'queue', undefined, handle.requestId);
        } catch (error) {
          handle.abandon();
          throw error;
        }
        if (!result || result.ok !== true) {
          return { ok: false, unknown: false, error: JSON.stringify(result && result.error || result || 'prompt rejected'), requestId: handle.requestId };
        }
        if (!hasPromptAcceptance(result, acceptedByCallback)) {
          return { ok: false, unknown: true, error: 'prompt returned ok without accepted evidence (onAccept missing)', requestId: handle.requestId };
        }
        return { ok: true, requestId: handle.requestId, accepted: true };
      });
    }

    if (state.phase === 'loading') {
      return h('div', { 'data-artifact-md-root': '', 'data-artifact-md-loading': '1', ref: rootRef, style: { padding: '18px' } }, t('loading'));
    }
    if (state.phase === 'error') {
      return h('div', { 'data-artifact-md-root': '', 'data-md-error': state.error.code || 'error', ref: rootRef, className: 'md-error' },
        h('strong', null, 'Markdown 预览无法读取'),
        h('div', null, state.error.message || ''),
        state.error.fallbackText
          ? h('pre', { 'data-md-fallback': '' }, state.error.fallbackText)
          : null,
        h('button', { type: 'button', className: 'md-btn', onClick: function () { void loadDocument(); } }, t('retry')));
    }

    const data = state.data;
    const documentInfo = data.document;
    const projection = data.projection;
    const annotationsUsable = data.annotationsState === 'available' || data.annotationsState === 'empty';
    const view = deriveReviewView(data, { carryover });
    const review = view.review;
    const activeView = viewTab === 'history' && view.counts.history > 0 ? 'history' : 'current';
    const checkedDrafts = selectedDraftIds(view, draftChecks);
    const checkedHighlights = selectedHighlights(view.currentHighlights, highlightChecks);
    const quoteComments = view.currentDrafts.concat(view.currentSent).filter(function (a) {
      return annotationScope(a) === 'quote';
    }).sort(function (a, b) { return ((a.origin && a.origin.start) || 0) - ((b.origin && b.origin.start) || 0); });
    const quoteNumber = {};
    quoteComments.forEach(function (a, index) { quoteNumber[a.id] = index + 1; });
    const flatMarks = [];
    for (const list of Object.values(highlightsByBlock)) for (const mark of list) flatMarks.push(mark);
    const slices = sliceBlocks(projection.blocks, flatMarks, { commentNumbers: quoteNumber });
    const slicesByBlockId = {};
    for (const slice of slices) slicesByBlockId[slice.blockId] = slice;
    fragmentIndexRef.current = buildFragmentIndex(slices);
    const headings = projection.blocks.filter(function (block) { return block.blockType === 'heading'; });
    const imagesByObject = {};
    for (const image of (data.images || [])) imagesByObject[image.objectId] = image;
    const objectsByBlock = {};
    const standaloneObjects = [];
    for (const object of (projection.objects || [])) {
      if (object.blockId) (objectsByBlock[object.blockId] || (objectsByBlock[object.blockId] = [])).push(object);
      else standaloneObjects.push(object);
    }
    standaloneObjects.sort(function (a, b) { return a.at - b.at; });

    function blockOuterStyle(block, base) {
      const hint = (projection.layoutHints || {})[block.blockId] || {};
      const style = Object.assign({}, base || {});
      if (hint.blockquoteDepth) {
        style.marginLeft = (hint.blockquoteDepth * 14) + 'px';
        style.borderLeft = '2px solid var(--dsw-alias-label-caption,#9aa4b2)';
        style.paddingLeft = '14px';
      }
      return style;
    }
    function listMeta(block) {
      const hint = (projection.layoutHints || {})[block.blockId] || {};
      const list = hint.list || null;
      if (!list) return { depth: 1, ordered: false, index: 1, continuation: false, marker: '•', style: blockOuterStyle(block), className: '' };
      const depth = Number.isInteger(list.depth) && list.depth > 0 ? list.depth : 1;
      const ordered = list.ordered === true;
      const index = Number.isInteger(list.index) ? list.index : 1;
      const marker = ordered ? (index + '.') : (depth === 1 ? '•' : (depth === 2 ? '◦' : '▪'));
      const style = blockOuterStyle(block, { paddingLeft: (18 + (depth - 1) * 18) + 'px' });
      const className = 'md-list-item-wrap' + (list.continuation ? ' md-list-continuation' : '') + (ordered ? ' md-list-ordered' : '');
      return { depth, ordered, index, continuation: list.continuation === true, marker, style, className };
    }

    function renderSliceSegments(block) {
      const slice = slicesByBlockId[block.blockId];
      if (!slice) return [];
      const out = [];
      for (let si = 0; si < slice.segments.length; si += 1) {
        const seg = slice.segments[si];
        let node = seg.text;
        if (block.blockType === 'code_block') {
          node = h('span', { className: 'md-tok md-tok-' + (seg.style.tokenType || 'plain') }, node);
        } else {
          if (seg.style.code) node = h('code', null, node);
          if (isSafeHttpLink(seg.style.href)) node = h('a', { href: safeLink(seg.style.href), target: '_blank', rel: 'noopener noreferrer' }, node);
          if (seg.style.strong) node = h('strong', null, node);
          if (seg.style.em) node = h('em', null, node);
          if (seg.style.del) node = h('del', null, node);
        }
        const hasComment = seg.commentIds.length > 0;
        const hasHighlight = seg.highlightIds.length > 0;
        if (hasComment || hasHighlight) {
          const attrs = {
            'data-md-fragment': block.blockId + ':' + si,
            'data-annotation-ids': seg.commentIds.join(' '),
            'data-highlight-ids': seg.highlightIds.join(' '),
          };
          if (hasComment) {
            attrs['data-md-highlight'] = '';
            attrs['data-annotation-id'] = seg.commentIds[0];
            attrs.title = seg.commentIds.map(function (id) { return quoteNumber[id] ? ('#' + quoteNumber[id]) : '批注'; }).join(' ');
          } else {
            attrs['data-md-highlight'] = 'pure';
            attrs.title = '重点';
          }
          node = h('mark', attrs, node);
        }
        let badges = null;
        if (seg.tailBadges.length > 0 || seg.tailOverflow > 0) {
          const children = seg.tailBadges.map(function (badge) {
            return h('span', {
              key: 'bd-' + badge.id, className: 'md-badge-num', 'data-md-decor': '1',
              'data-md-badge-id': badge.id, 'data-md-badge-ids': badge.id, 'data-md-badge-number': String(badge.number ?? ''),
              title: '批注 ' + (badge.number ? ('#' + badge.number) : ''),
            }, badge.number ? ('#' + badge.number) : '#');
          });
          if (seg.tailOverflow > 0) {
            const hiddenIds = (seg.tailOverflowIds && seg.tailOverflowIds.length > 0) ? seg.tailOverflowIds : seg.tailBadges.map(function (b) { return b.id; });
            children.push(h('span', {
              key: 'overflow', className: 'md-badge-num md-badge-overflow', 'data-md-decor': '1',
              'data-md-badge-overflow': String(seg.tailOverflow), 'data-md-badge-ids': hiddenIds.join(' '),
              title: '同尾还有 ' + seg.tailOverflow + ' 条批注' + (hiddenIds.length ? '：#' + hiddenIds.map(function (id) { return quoteNumber[id] || '?'; }).join(' #') : ''),
            }, '+' + seg.tailOverflow));
          }
          badges = h('span', { className: 'md-tail-badges', 'data-md-decor': '1' }, children);
        }
        out.push(h(React.Fragment, { key: block.blockId + ':seg:' + si }, node, badges));
      }
      return out;
    }

    const contentChildren = [];
    let standaloneIndex = 0;
    let i = 0;
    while (i < projection.blocks.length) {
      const block = projection.blocks[i];
      while (standaloneIndex < standaloneObjects.length && standaloneObjects[standaloneIndex].at <= block.tStart) {
        contentChildren.push(renderObjectCard(standaloneObjects[standaloneIndex], imagesByObject[standaloneObjects[standaloneIndex].id], sessionId));
        standaloneIndex += 1;
      }
      if (block.blockType === 'table_cell') {
        const tableIndex = block.tableIndex;
        const cells = [];
        while (i < projection.blocks.length && projection.blocks[i].blockType === 'table_cell' && projection.blocks[i].tableIndex === tableIndex) {
          cells.push(projection.blocks[i]); i += 1;
        }
        const rows = new Map();
        for (const cell of cells) {
          if (!rows.has(cell.cell.row)) rows.set(cell.cell.row, new Map());
          rows.get(cell.cell.row).set(cell.cell.col, cell);
        }
        const rowNumbers = Array.from(rows.keys()).sort(function (a, b) { return a - b; });
        const tableChildren = [];
        for (const r of rowNumbers) {
          const colMap = rows.get(r);
          const cols = Array.from(colMap.keys()).sort(function (a, b) { return a - b; });
          const tag = r === 0 ? 'th' : 'td';
          tableChildren.push(h('tr', { key: 'tr' + r }, cols.map(function (c) {
            const cell = colMap.get(c);
            return h(tag, { key: cell.blockId, 'data-md-block': cell.blockId, className: 'md-block' }, renderSliceSegments(cell));
          })));
        }
        const firstHint = (projection.layoutHints || {})[cells[0].blockId] || {};
        const tableStyle = {};
        if (firstHint.list && firstHint.list.depth > 1) tableStyle.marginLeft = ((firstHint.list.depth - 1) * 18) + 'px';
        if (firstHint.blockquoteDepth) { tableStyle.marginLeft = (firstHint.blockquoteDepth * 14) + 'px'; tableStyle.borderLeft = '2px solid var(--dsw-alias-label-caption,#9aa4b2)'; tableStyle.paddingLeft = '14px'; }
        contentChildren.push(h('table', { className: 'md-table', key: 'table' + tableIndex, style: tableStyle }, h('tbody', null, tableChildren)));
        continue;
      }
      if (block.blockType === 'heading') {
        const level = Math.min(6, Math.max(1, (block.heading && block.heading.level) || 1));
        const htag = 'h' + level;
        const id = 'mdh-' + instanceId + '-' + block.blockId;
        contentChildren.push(h(htag, {
          key: block.blockId, id, 'data-md-block': block.blockId, className: 'md-block', style: blockOuterStyle(block),
        }, renderSliceSegments(block)));
      } else if (block.blockType === 'code_block') {
        contentChildren.push(h('div', { className: 'md-code', key: block.blockId, style: blockOuterStyle(block) },
          h('div', { className: 'md-code-head' },
            h('span', { className: 'md-code-lang' }, (block.code && block.code.language) || 'code'),
            h('button', { type: 'button', className: 'md-code-copy', 'data-md-action': 'copy-code', 'data-md-block-id': block.blockId, onClick: function () { void copyCodeBlock(block); } }, '复制')),
          h('pre', { 'data-md-block': block.blockId, className: 'md-block' }, h('code', null, renderSliceSegments(block)))));
      } else if (block.blockType === 'list_item_paragraph') {
        const meta = listMeta(block);
        contentChildren.push(h('div', {
          className: meta.className, key: block.blockId, style: meta.style,
          'data-md-list-depth': String(meta.depth), 'data-md-list-marker': meta.marker,
          'data-md-list-continuation': meta.continuation ? '1' : '0',
        },
        h('div', { 'data-md-block': block.blockId, className: 'md-block' }, renderSliceSegments(block))));
      } else {
        contentChildren.push(h('p', { key: block.blockId, 'data-md-block': block.blockId, className: 'md-block', style: blockOuterStyle(block) },
          renderSliceSegments(block)));
      }
      for (const object of (objectsByBlock[block.blockId] || [])) {
        contentChildren.push(renderObjectCard(object, imagesByObject[object.id], sessionId));
      }
      i += 1;
    }
    while (standaloneIndex < standaloneObjects.length) {
      const object = standaloneObjects[standaloneIndex];
      contentChildren.push(renderObjectCard(object, imagesByObject[object.id], sessionId));
      standaloneIndex += 1;
    }

    function focusAnnotation(id) {
      const root = rootRef.current;
      const entry = fragmentIndexRef.current[id];
      if (!root || !entry || entry.fragments.length === 0) return;
      const keys = new Set(entry.fragments.map(function (f) { return f.blockId + ':' + f.segmentIndex; }));
      const el = Array.from(root.querySelectorAll('[data-md-fragment]')).find(function (node) { return keys.has(node.getAttribute('data-md-fragment')); });
      if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    function idFromMark(mark) {
      if (!mark) return null;
      const comments = (mark.getAttribute('data-annotation-ids') || '').split(' ').filter(Boolean);
      if (comments.length) return comments[0];
      const highlights = (mark.getAttribute('data-highlight-ids') || '').split(' ').filter(Boolean);
      return highlights[0] || null;
    }
    function idFromBadge(badge) {
      if (!badge) return null;
      const ids = (badge.getAttribute('data-md-badge-ids') || '').split(' ').filter(Boolean);
      return ids[0] || null;
    }
    function onReaderMouseOver(event) {
      const target = event.target;
      if (!target || !target.closest) return;
      const mark = target.closest('mark[data-md-fragment]');
      if (mark) {
        const id = idFromMark(mark);
        if (id) setHoverId(id);
        return;
      }
      const badge = target.closest('.md-badge-num[data-md-badge-ids]');
      if (badge) {
        const id = idFromBadge(badge);
        if (id) setHoverId(id);
      }
    }
    function onReaderMouseOut(event) {
      const target = event.target;
      if (!target || !target.closest) return;
      const mark = target.closest('mark[data-md-fragment]');
      const badge = mark ? null : target.closest('.md-badge-num[data-md-badge-ids]');
      if (!mark && !badge) return;
      const id = mark ? idFromMark(mark) : idFromBadge(badge);
      if (!id) return;
      const related = event.relatedTarget;
      if (related && related.closest && (related.closest('mark[data-md-fragment]') || related.closest('.md-badge-num[data-md-badge-ids]'))) return;
      setHoverId(function (prev) { return prev === id ? null : prev; });
    }
    function onReaderClick(event) {
      const target = event.target;
      if (!target || !target.closest) return;
      if (target.closest('a, button')) return;
      const mark = target.closest('mark[data-md-fragment]');
      const badge = mark ? null : target.closest('.md-badge-num[data-md-badge-ids]');
      if (!mark && !badge) return;
      const id = mark ? idFromMark(mark) : idFromBadge(badge);
      if (!id) return;
      setHoverId(id);
      const root = rootRef.current;
      if (!root) return;
      const card = Array.from(root.querySelectorAll('[data-md-card-id]')).find(function (node) { return node.getAttribute('data-md-card-id') === id; });
      if (card && card.scrollIntoView) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    const side = renderSidebar(h, { view, activeView, busy, editingId, editBody, draftChecks, highlightChecks, hoverId, quoteNumber, checkedHighlights, docNoteOpen, docNoteBody,
      setViewTab, setHoverId, startEdit, saveEdit, setEditingId, setEditBody, requestDelete, requestAgain, resolveOne, reselectItem, copyAsDocumentDraft,
      doDelete, discardCarryover, focusAnnotation, toggleDraftCheck, toggleHighlightCheck, cancelHighlight, openContextFromExplicitSelection, openHighlightPreview,
      setDocNoteOpen, setDocNoteBody, saveDocumentNote, t });

    const notices = [];
    if (!documentInfo.writeAllowed) notices.push(t('outside'));
    if (!annotationsUsable) notices.push(t('unavailable'));
    for (const item of view.priority) notices.push(item.text);
    if (data.approval) notices.push('当前版已定稿（' + String(data.approval.approvedAt || '').slice(0, 19).replace('T', ' ') + '）');

    const approveButton = h('button', {
      type: 'button', className: 'md-btn', 'data-md-action': 'approve',
      disabled: busy || !documentInfo.writeAllowed || !annotationsUsable || !!data.approval,
      'data-approval-state': data.approval ? 'current' : 'none',
      title: '本地签收当前版本并留痕，不向 Agent 发送任何消息；文档改动后自动失效',
      onClick: requestApprove,
    }, data.approval ? t('alreadyApproved') : t('approve'));
    const topbar = h('div', { className: 'md-top' },
      h('span', { className: 'md-path', title: documentInfo.displayPath || documentInfo.workspaceRelPath || path }, basename(path)),
      h('button', { type: 'button', className: 'md-debug-btn', 'data-md-action': 'toggle-info', 'aria-label': '版本信息与更多', 'aria-expanded': infoOpen ? 'true' : 'false', onClick: function () { setInfoOpen(!infoOpen); } }, 'ⓘ'),
      h('button', {
        type: 'button', className: 'md-btn', 'data-md-action': 'toggle-toc', 'aria-expanded': tocOpen ? 'true' : 'false',
        onMouseDown: function (event) { event.preventDefault(); },
        onClick: function () { setTocOpen(function (prev) { const next = !prev; if (next) setSideOpen(false); return next; }); },
      }, tocOpen ? t('tocToggle') : t('tocShow')),
      h('button', {
        type: 'button', className: 'md-btn md-narrow-only', 'data-md-action': 'toggle-side', 'aria-expanded': sideOpen ? 'true' : 'false',
        onMouseDown: function (event) { event.preventDefault(); },
        onClick: function () { setSideOpen(function (prev) { const next = !prev; if (next) setTocOpen(false); return next; }); },
      }, sideOpen ? t('sideHide') : t('sideToggle')),
      sidebarFullscreen
        ? h('button', { type: 'button', className: 'md-btn', 'data-md-action': 'exit-fullscreen', onClick: exitFullscreen }, t('exitFullscreen'))
        : h('button', { type: 'button', className: 'md-btn', 'data-md-action': 'enter-fullscreen', onClick: enterFullscreen }, t('fullscreen')));
    const infoPop = h('div', { className: 'md-info-pop', 'data-md-info-pop': '', hidden: !infoOpen },
      h('span', { 'data-md-revision': documentInfo.revisionSha256 }, 'rev ' + documentInfo.revisionSha256.slice(0, 8)),
      h('span', { 'data-md-projection-version': projection.projectionVersion }, projection.projectionVersion),
      h('span', { 'data-md-state': data.annotationsState, 'data-md-generation': String(data.generation ?? '') }, data.annotationsState + ' · gen ' + String(data.generation ?? '')),
      h('span', { 'data-md-review-epoch': String(data.reviewEpoch ?? '') }, 'reviewEpoch ' + String(data.reviewEpoch ?? '')),
      h('span', null, '当前 ' + view.counts.current + ' · 历史 ' + view.counts.history),
      h('span', { className: 'md-info-approve' }, approveButton));

    const toc = tocOpen ? h('nav', { className: 'md-toc', 'data-md-toc': '' },
      h('div', { className: 'md-toc-title' }, t('toc')),
      headings.length === 0 ? h('div', null, '（无标题）') : headings.map(function (block) {
        return h('button', {
          type: 'button', key: block.blockId, className: 'md-toc-item',
          'data-md-toc-item': block.blockId, style: { paddingLeft: (((block.heading && block.heading.level) || 1) * 4) + 'px' },
          onClick: function () {
            const target = document.getElementById('mdh-' + instanceId + '-' + block.blockId);
            if (target && target.scrollIntoView) target.scrollIntoView({ block: 'start', behavior: 'smooth' });
          },
        }, block.text);
      })) : null;

    const bubble = selection ? renderSelectionBubble(h, { selection, selectionNote, setSelectionNote, setSelection, clearBrowserSelection, saveSelectionAnnotation, busy, t }) : null;

    const contextNode = contextMenu ? renderContextMenu(h, contextMenu, busy, { join: joinFromContext, highlight: highlightFromContext, annotate: annotateFromContext, copy: copyFromContext },
      typeof window !== 'undefined' ? window.innerWidth : 1200, typeof window !== 'undefined' ? window.innerHeight : 900) : null;

    const confirmNode = confirmState ? renderConfirm(h, { confirmState, view, busy, checkedDrafts, draftChecks, generalNote, setGeneralNote, toggleDraftCheck, doSubmitDrafts, doApprove, doAgain, joinHighlightsConfirm, copyInsertFallback, setConfirmState, doDelete, t }) : null;

    const bottom = renderBottomBar(h, { checkedCount: checkedDrafts.length, sendableCount: view.sendableDraftIds.length, busy, writable: documentInfo.writeAllowed, usable: annotationsUsable, requestSubmitDrafts, t });

    return h('div', {
      'data-artifact-md-root': '', 'data-artifact-md-ready': '1', ref: rootRef,
      'data-artifact-md-fullscreen': sidebarFullscreen ? '1' : '0',
      'data-md-doc-id': documentInfo.docId, 'data-md-revision': documentInfo.revisionSha256,
      'data-md-generation': String(data.generation ?? ''),
      'data-md-projection-version': projection.projectionVersion,
      'data-md-state': data.annotationsState,
      'data-md-review-epoch': String(data.reviewEpoch ?? ''),
      'data-md-approval': data.approval ? 'current' : 'none',
      'data-md-toc-open': tocOpen ? '1' : '0',
      'data-md-side-open': sideOpen ? '1' : '0',
      'data-md-view-tab': activeView,
      'data-md-history-count': String(view.counts.history),
      onPointerDownCapture: function () { activeReaderId = instanceId; },
    },
      topbar,
      infoPop,
      notices.length > 0 ? h('div', { className: 'md-banner', 'data-md-banner': '', 'data-md-priority': view.priority.length ? '1' : '0' }, h('span', null, notices.join(' · '))) : null,
      h('div', { className: 'md-layout' },
        toc,
        h('main', { className: 'md-main' },
          h('article', {
            className: 'md-reader', 'data-md-content': '', ref: contentRef,
            onContextMenu: onReaderContextMenu, onMouseOver: onReaderMouseOver, onMouseOut: onReaderMouseOut, onMouseLeave: function () { setHoverId(null); }, onClick: onReaderClick,
          }, contentChildren)),
        side),
      bottom,
      bubble,
      contextNode,
      confirmNode,
      toast ? h('div', { className: 'md-toast', 'data-md-toast': '' }, toast) : null);
  }

  return {
    inject: ['slots', 'documentPreviews', 'sessions'],
    apply(ctx) {
      sidebarRightService = ctx.sidebarRight || sidebarRightService;
      sessionsService = ctx.sessions || sessionsService;
      ctx.effect(function () { return installStyle(); }, 'dsh-artifact-workbench-md: styles');
      ctx.effect(function () {
        return ctx.documentPreviews.register({
          id: RENDERER_ID,
          extensions: ['md', 'markdown'],
          priority: 'builtin',
          title: function () { return 'Markdown 沉浸阅读'; },
          loading: 'renderer',
          wrap: false,
          sourceLines: false,
        });
      }, 'dsh-artifact-workbench-md: document preview metadata');
      ctx.effect(function () {
        return ctx.slots.inject('sidebar.right.tab.document', function () {
          return ctx.slots.register({ name: 'sidebar.right.tab.document', key: RENDERER_ID }, MarkdownBody);
        });
      }, 'dsh-artifact-workbench-md: document preview body');
    },
  };
}

export { createMarkdownModule, buildReviewMessage };

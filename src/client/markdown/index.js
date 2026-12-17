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
import { deriveReviewState, annotationScope, annotationVisibility, annotationDisposition, hasPromptAcceptance } from './review-state.js';
import { sliceBlocks, buildFragmentIndex } from './slices.js';

const MD_NS = 'dsh-artifact-workbench-md';
const RENDERER_ID = 'dsh-artifact-workbench/md';
const STYLE_ID = 'dsh-artifact-workbench-md/style';

const CSS = `
[data-artifact-md-root]{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-size:15px;line-height:1.7;box-sizing:border-box;container-type:inline-size;container-name:mdroot}
[data-artifact-md-root] *{box-sizing:border-box}
[data-artifact-md-root] .md-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 12px;border-bottom:1px solid var(--dsw-alias-border-l2,#d0d7de);background:var(--dsw-alias-bg-base,#fff);position:sticky;top:0;z-index:3}
[data-artifact-md-root] .md-path{font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1 1 120px;min-width:80px}
[data-artifact-md-root] .md-badge{font-size:11px;border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:999px;padding:1px 7px;color:var(--dsw-alias-label-secondary,#59636e);white-space:nowrap}
[data-artifact-md-root] .md-btn{font:inherit;font-size:12px;padding:4px 9px;border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:6px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);cursor:pointer}
[data-artifact-md-root] .md-btn[disabled]{opacity:.45;cursor:not-allowed}
[data-artifact-md-root] .md-btn.md-primary{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#2563eb));border-color:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#2563eb));color:var(--dsw-alias-label-primary-inverted,#fff)}
[data-artifact-md-root] .md-btn.md-primary:hover:not([disabled]){background:var(--dsw-alias-button-primary-hover,#2563eb);border-color:var(--dsw-alias-button-primary-hover,#2563eb)}
[data-artifact-md-root] .md-layout{display:flex;flex:1 1 auto;min-height:0;gap:0;overflow:hidden}
[data-artifact-md-root] .md-toc{flex:0 0 205px;max-width:235px;overflow:auto;padding:12px 10px;border-right:1px solid var(--dsw-alias-border-l2,#d0d7de);font-size:12px}
[data-artifact-md-root] .md-toc[hidden]{display:none}
[data-artifact-md-root] .md-toc-title{font-weight:700;color:var(--dsw-alias-label-secondary,#59636e);margin-bottom:6px}
[data-artifact-md-root] .md-toc-item{display:block;width:100%;text-align:left;border:0;background:transparent;color:var(--dsw-alias-label-primary,#1f2328);padding:2px 4px;border-radius:4px;font:inherit;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-artifact-md-root] .md-toc-item:hover{background:var(--dsw-alias-interactive-bg-hover,#f2f4f7)}
[data-artifact-md-root] .md-main{flex:1 1 auto;min-width:0;overflow:auto;padding:18px 18px 30px}
[data-artifact-md-root] .md-reader{max-width:860px;min-width:0;margin:0 auto}
[data-artifact-md-root] .md-block{white-space:pre-wrap;overflow-wrap:anywhere;margin:0 0 10px}
[data-artifact-md-root] h1.md-block{font-size:27px;line-height:1.3;margin-top:18px}
[data-artifact-md-root] h2.md-block{font-size:22px;line-height:1.35;margin-top:18px}
[data-artifact-md-root] h3.md-block{font-size:18px;line-height:1.4;margin-top:14px}
[data-artifact-md-root] h4.md-block,[data-artifact-md-root] h5.md-block,[data-artifact-md-root] h6.md-block{font-size:15px;margin-top:12px}
[data-artifact-md-root] .md-list-item-wrap{position:relative;padding-left:18px}
[data-artifact-md-root] .md-list-item-wrap::before{content:'•';position:absolute;left:4px;top:0;color:var(--dsw-alias-label-tertiary,#6e7781)}
[data-artifact-md-root] .md-list-item-wrap[data-md-list-marker]::before{content:attr(data-md-list-marker);left:0;width:15px;text-align:right;font-variant-numeric:tabular-nums}
[data-artifact-md-root] .md-list-item-wrap[data-md-list-continuation="1"]::before{content:none}
[data-artifact-md-root] .md-code{position:relative;margin:0 0 12px;border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:6px;overflow:hidden}
[data-artifact-md-root] .md-code-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:2px 8px;border-bottom:1px solid var(--dsw-alias-border-l2,#d0d7de);background:var(--dsw-alias-markdown-code-block,#f6f8fa)}
[data-artifact-md-root] .md-code-lang{font-size:11px;color:var(--dsw-alias-label-secondary,#59636e)}
[data-artifact-md-root] .md-code-copy{font:inherit;font-size:11px;padding:1px 7px;border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:5px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-secondary,#59636e);cursor:pointer}
[data-artifact-md-root] .md-code-copy:hover{background:var(--dsw-alias-interactive-bg-hover,#f2f4f7)}
[data-artifact-md-root] .md-tok-keyword{color:var(--dsw-alias-brand-primary,#2563eb);font-weight:600}
[data-artifact-md-root] .md-tok-string{color:color-mix(in srgb,currentColor 55%,#0a8f6a)}
[data-artifact-md-root] .md-tok-comment{color:var(--dsw-alias-label-tertiary,#6e7781);font-style:italic}
[data-artifact-md-root] .md-tok-number{color:color-mix(in srgb,currentColor 55%,#b45309)}
[data-artifact-md-root] .md-tok-literal{color:color-mix(in srgb,currentColor 55%,#7c3aed)}
[data-artifact-md-root] .md-tok-function{color:color-mix(in srgb,currentColor 55%,#7c3aed)}
[data-artifact-md-root] .md-tail-badges{white-space:nowrap}
[data-artifact-md-root] .md-badge-num{display:inline-block;font-size:10px;line-height:1.35;padding:0 4px;margin-left:2px;border-radius:999px;background:color-mix(in srgb,currentColor 12%,transparent);border:1px solid color-mix(in srgb,currentColor 22%,transparent);color:inherit;vertical-align:super;cursor:default;user-select:none}
[data-artifact-md-root] .md-badge-overflow{font-weight:700}
[data-artifact-md-root] pre.md-block{padding:10px 12px;margin:0;overflow:auto;font-size:13px;line-height:1.5;background:var(--dsw-alias-markdown-code-block,#f6f8fa);white-space:pre}
[data-artifact-md-root] pre.md-block code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:inherit;background:transparent}
[data-artifact-md-root] code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.92em;background:var(--dsw-alias-markdown-code-block,#f2f4f7);border-radius:3px;padding:0 3px}
[data-artifact-md-root] table.md-table{border-collapse:collapse;margin:8px 0 14px;max-width:100%;font-size:13px}
[data-artifact-md-root] table.md-table th,[data-artifact-md-root] table.md-table td{border:1px solid var(--dsw-alias-border-l2,#d0d7de);padding:4px 8px;vertical-align:top;white-space:pre-wrap;overflow-wrap:anywhere}
[data-artifact-md-root] table.md-table th{background:var(--dsw-alias-markdown-code-block,#f6f8fa);font-weight:600}
[data-artifact-md-root] mark[data-md-highlight]{background:rgba(245,158,11,.16);color:inherit;border-radius:2px;padding:0 1px;cursor:pointer;box-shadow:inset 0 -1px 0 rgba(217,119,6,.32)}
[data-artifact-md-root] mark[data-md-highlight][data-location='pending']{background:rgba(148,163,184,.25);text-decoration:line-through}
[data-artifact-md-root] .md-side{flex:0 0 300px;max-width:340px;overflow:auto;padding:12px 12px 20px;border-left:1px solid var(--dsw-alias-border-l2,#d0d7de);background:var(--dsw-alias-bg-layer-1,#f8fafc)}
[data-artifact-md-root] .md-side-title{font-weight:700;margin:0 0 8px;font-size:13px}
[data-artifact-md-root] .md-card{border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:8px;padding:8px 10px;margin:0 0 10px;background:var(--dsw-alias-bg-base,#fff)}
[data-artifact-md-root] .md-card[data-location-state='pending']{border-style:dashed;opacity:.85}
[data-artifact-md-root] .md-card-meta{display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:11px;color:var(--dsw-alias-label-secondary,#59636e);margin-bottom:4px}
[data-artifact-md-root] .md-card-exact{border-left:3px solid var(--dsw-alias-brand-primary,#2563eb);padding:2px 6px;margin:4px 0;color:var(--dsw-alias-label-secondary,#374151);white-space:pre-wrap;font-size:12px;max-height:90px;overflow:auto}
[data-artifact-md-root] .md-card-body{white-space:pre-wrap;font-size:13px}
[data-artifact-md-root] .md-bottom{flex:0 0 auto;display:flex;gap:8px;align-items:center;flex-wrap:wrap;border-top:1px solid var(--dsw-alias-border-l2,#d0d7de);padding:8px 12px;background:var(--dsw-alias-bg-base,#fff);position:sticky;bottom:0;z-index:4}
[data-artifact-md-root] .md-bottom textarea{flex:1 1 180px;min-height:36px;max-height:90px;font:inherit;font-size:13px;padding:4px 6px;border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:6px;background:var(--dsw-alias-bg-base,#fff);color:inherit;resize:vertical}
[data-artifact-md-root] .md-count{font-size:12px;color:var(--dsw-alias-label-secondary,#59636e);white-space:nowrap}
[data-artifact-md-root] .md-toast{position:fixed;left:50%;bottom:76px;transform:translateX(-50%);z-index:100;background:var(--dsw-alias-toast-bg,var(--dsw-alias-tooltip-bg,#1f2328));color:var(--dsw-alias-toast-label,#fff);padding:6px 12px;border-radius:8px;font-size:12px;max-width:80vw}
[data-artifact-md-root] .md-bubble{position:fixed;z-index:90;width:320px;max-width:92vw;background:var(--dsw-alias-bg-base,#fff);border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.18);padding:8px}
[data-artifact-md-root] .md-bubble textarea{width:100%;min-height:60px;font:inherit;font-size:13px;border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:6px;padding:4px 6px;background:var(--dsw-alias-bg-base,#fff);color:inherit}
[data-artifact-md-root] .md-bubble-row{display:flex;gap:6px;justify-content:flex-end;margin-top:6px;align-items:center}
[data-artifact-md-root] .md-banner{padding:6px 12px;background:rgba(250,204,21,.22);border-bottom:1px solid var(--dsw-alias-border-l2,#d0d7de);font-size:12px}
[data-artifact-md-root] .md-object{margin:10px 0 14px;border:1px dashed var(--dsw-alias-border-l2,#d0d7de);border-radius:8px;padding:8px 10px;font-size:12px;color:var(--dsw-alias-label-secondary,#59636e);white-space:pre-wrap}
[data-artifact-md-root] .md-object[data-md-object="mermaid_fence"]{background:var(--dsw-alias-bg-layer-1,#f8fafc)}
[data-artifact-md-root] .md-object pre{max-height:180px;overflow:auto;margin:4px 0 0;font-size:12px;white-space:pre}
[data-artifact-md-root] .md-object img{max-width:100%;height:auto;display:block;border-radius:4px}
[data-artifact-md-root] .md-error{padding:16px;font-size:13px}
[data-artifact-md-root] .md-error pre{white-space:pre-wrap;max-height:50vh;overflow:auto;border:1px solid var(--dsw-alias-border-l2,#d0d7de);padding:8px;border-radius:6px}
[data-artifact-md-root][data-artifact-md-fullscreen="1"] .md-main{padding-left:24px;padding-right:24px}
@container mdroot (max-width: 1000px){
  [data-artifact-md-root] .md-layout{flex-direction:column;overflow:auto}
  [data-artifact-md-root] .md-toc{flex:none;max-width:none;border-right:0;border-bottom:1px solid var(--dsw-alias-border-l2,#d0d7de);max-height:150px}
  [data-artifact-md-root] .md-side{flex:none;max-width:none;border-left:0;border-top:1px solid var(--dsw-alias-border-l2,#d0d7de)}
  [data-artifact-md-root] .md-main{overflow:visible;padding:12px;flex:none}

[data-artifact-md-root] .md-debug-btn{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#59636e);cursor:pointer;font:inherit;font-size:14px;padding:2px 6px;border-radius:6px}
[data-artifact-md-root] .md-debug-btn:hover{background:var(--dsw-alias-interactive-bg-hover,#f2f4f7)}
[data-artifact-md-root] .md-info-pop{display:flex;flex-wrap:wrap;gap:6px;padding:6px 12px;border-bottom:1px solid var(--dsw-alias-border-l2,#d0d7de);font-size:11px;color:var(--dsw-alias-label-secondary,#59636e);background:var(--dsw-alias-bg-layer-1,#f8fafc)}
[data-artifact-md-root] .md-banner{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
[data-artifact-md-root] .md-banner-actions{display:flex;gap:6px;flex-wrap:wrap;margin-left:auto}
[data-artifact-md-root] .md-ctx-menu{position:fixed;z-index:130;min-width:176px;padding:4px;border-radius:8px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);border:1px solid var(--dsw-alias-border-l2,#d0d7de);box-shadow:0 8px 28px rgba(0,0,0,.22)}
[data-artifact-md-root] .md-ctx-menu button{display:block;width:100%;text-align:left;border:0;background:transparent;color:inherit;font:inherit;font-size:12px;padding:6px 9px;border-radius:5px;cursor:pointer}
[data-artifact-md-root] .md-ctx-menu button:hover:not([disabled]){background:var(--dsw-alias-interactive-bg-hover,#f2f4f7)}
[data-artifact-md-root] .md-ctx-menu button[disabled]{opacity:.45;cursor:not-allowed}
[data-artifact-md-root] .md-ctx-menu hr{border:0;border-top:1px solid var(--dsw-alias-border-l2,#d0d7de);margin:3px 0}
[data-artifact-md-root] .md-confirm{position:fixed;z-index:140;left:50%;top:40%;transform:translate(-50%,-50%);width:min(420px,90vw);padding:14px 16px;border-radius:10px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);border:1px solid var(--dsw-alias-border-l2,#d0d7de);box-shadow:0 16px 48px rgba(0,0,0,.32);font-size:13px}
[data-artifact-md-root] .md-confirm h4{margin:0 0 8px;font-size:14px}
[data-artifact-md-root] .md-confirm p{margin:0 0 10px;line-height:1.6}
[data-artifact-md-root] .md-confirm-actions{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}
[data-artifact-md-root] .md-card-actions{display:flex;gap:5px;flex-wrap:wrap;margin-top:6px}
[data-artifact-md-root] .md-card-actions button{font:inherit;font-size:11px;padding:2px 7px;border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:5px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);cursor:pointer}
[data-artifact-md-root] .md-card-actions button:hover{background:var(--dsw-alias-interactive-bg-hover,#f2f4f7)}
[data-artifact-md-root] .md-card[data-hover-linked="1"]{outline:2px solid var(--dsw-alias-brand-primary,#2563eb);outline-offset:1px}
[data-artifact-md-root] .md-card[data-highlighted="1"]{outline:2px solid var(--dsw-alias-brand-primary,#2563eb);outline-offset:1px}
[data-artifact-md-root] .md-side-group{margin:10px 0 4px;font-size:11px;font-weight:700;color:var(--dsw-alias-label-secondary,#59636e)}
[data-artifact-md-root] mark[data-md-highlight="pure"]{background:rgba(96,165,250,.18);color:inherit;border-radius:2px;padding:0 1px;cursor:pointer}
[data-artifact-md-root] mark[data-md-fragment][data-md-hover="1"]{box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-brand-primary,#2563eb) 35%,transparent);border-radius:3px}
[data-artifact-md-root] .md-card[data-kind="highlight"]{border-style:dashed}
[data-artifact-md-root] .md-card-editing textarea{width:100%;min-height:56px;font:inherit;font-size:12px;border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:5px;padding:4px 6px;background:var(--dsw-alias-bg-base,#fff);color:inherit}
[data-artifact-md-root] .md-card-body{white-space:pre-wrap}
[data-artifact-md-root] .md-highlight-note{font-size:11px;color:var(--dsw-alias-label-secondary,#59636e)}
}
`;

const TEXT = {
  loading: '正在载入 Markdown…',
  retry: '重试',
  toc: '目录',
  tocToggle: '收起目录',
  tocShow: '展开目录',
  fullscreen: '沉浸阅读',
  exitFullscreen: '退出全屏',
  review: '批注',
  pending: '待发送',
  draft: '草稿',
  submitted: '已提交',
  bound: '已绑定',
  pendingLoc: '待核对',
  unavailable: '批注不可用，正文只读',
  outside: '工作区外：正文只读，不保存批注',
  noAnnotations: '还没有批注。选中正文 ≥2 个可见字素簇即可添加。',
  addAnnotation: '添加批注',
  save: '保存批注',
  cancel: '取消',
  notePlaceholder: '本轮审阅说明（可选，随上方待发送项一起发出）',
  submit: '发给当前 Agent',
  approve: '定稿通过',
  alreadyApproved: '✓ 当前版已定稿',
  sending: '提交中…',
  saved: '已保存批注',
  submittedOk: '已受理（accepted）· 等待 Agent 处理结果',
  sendingUnknown: '发送结果待核实（unknown），不会自动重发',
  stale: '文件或批注已更新（409 stale），已重新读取，请重试',
  emptyDraft: '没有待提交批注，也没有补充想法',
  draftBlocksApprove: '还有未发送草稿或待核对旧批注，不能定稿',
  notWritable: '当前文档只读，不能保存批注',
  noRequired: '需要至少 2 个可见字素簇',
  prevVersion: '文档已自动更新至新版（无需手动刷新）',
  approvalExpired: '文件已改版：旧批准失效，批注待人工确认',
  packetTooLarge: 'ReviewPacket 超过 32 KiB / 24,000 码点预算，请拆成多批',
  sourceUnavailable: 'Mermaid / 图片占位：Gate 1 仅安全展示源码与占位，不做实图渲染',
};

let h = null;
let styleInstalled = false;
let sidebarRightService = null;
let sessionsService = null;
let instanceCounter = 0;
let activeReaderId = null;

function installStyle() {
  if (typeof document === 'undefined') return function () {};
  const existing = document.getElementById(STYLE_ID);
  if (existing) { styleInstalled = true; return function () {}; }
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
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

function createMarkdownModule(require) {
  const React = require('react');
  h = React.createElement;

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
    const autoUpdatedRef = React.useRef(null);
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
    const tocOpenHook = React.useState(true);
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
        setState({ phase: 'ok', data, error: null });
        activeReaderId = instanceId;
        if (content && typeof content.loaded === 'function') content.loaded(data.document.revisionSha256);
        if (previous && previous.document && previous.document.revisionSha256 !== data.document.revisionSha256) {
          autoUpdatedRef.current = data.document.revisionSha256;
          contextSeqRef.current += 1;
          setSelection(null);
          setContextMenu(null);
          setConfirmState(null);
          setEditingId(null);
          flash(t('prevVersion'));
        } else if (!previous) {
          autoUpdatedRef.current = null;
        }
        if (previous && previous.approval && !data.approval) flash(t('approvalExpired'));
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
    }, [confirmState, contextMenu, selection, editingId, sidebarFullscreen, instanceId]);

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
      for (const annotation of state.data.annotations || []) {
        const location = annotation.location && annotation.location.state;
        if (!annotation.origin || !Array.isArray(annotation.origin.segments)) continue;
        if (location !== 'bound') continue;
        if (annotationScope(annotation) !== 'quote') continue;
        if (annotationVisibility(annotation) === 'hidden') continue;
        for (const segment of annotation.origin.segments) {
          (map[segment.blockId] || (map[segment.blockId] = [])).push({
            start: segment.start, end: segment.end, id: annotation.id, location, kind: 'comment',
          });
        }
      }
      for (const highlight of state.data.highlights || []) {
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
      if (target.closest('a, button, input, textarea, select, option, [data-md-decor="1"], [data-md-object], .md-object, .md-code-tools, .md-toc, .md-bubble, .md-ctx-menu, .md-confirm, .md-side, .md-top, .md-bottom, .md-banner')) return;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount !== 1) return;
      const range = sel.getRangeAt(0);
      if (range.collapsed) return;
      if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return;
      // A7: only intercept when the pointer actually hits one of the rendered
      // line rects of the selected text (not the enclosing box / blank space).
      let hit = false;
      try {
        const rects = range.getClientRects();
        for (let i = 0; i < rects.length; i += 1) {
          const r = rects[i];
          if (r.width <= 0 || r.height <= 0) continue;
          if (event.clientX >= r.left - 2 && event.clientX <= r.right + 2 && event.clientY >= r.top - 2 && event.clientY <= r.bottom + 2) { hit = true; break; }
        }
      } catch (error) { hit = false; }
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
      setSelectionNote('');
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
        flash('已添加高亮标注');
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

    function promoteHighlight(highlight) {
      if (busy || !highlight) return;
      const origin = highlight.origin;
      if (!origin) return;
      setEditingId(null); setEditBody('');
      setSelection({ start: origin.start, end: origin.end, exact: origin.exact, rect: { left: 120, top: 120, bottom: 120, right: 120 }, source: 'highlight', highlightId: highlight.id, expectedVersion: highlight.version });
      setSelectionNote('');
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
        let result;
        if (selection.highlightId) {
          result = await postJson('md/highlights', {
            sessionId, path, op: 'promote', opId: newOpId('hl-promote'),
            id: selection.highlightId, expectedVersion: selection.expectedVersion, body: note,
            baseRevisionSha256: doc.revisionSha256, baseGeneration: state.data.highlightGeneration,
            baseAnnotationGeneration: state.data.generation, author: { id: 'local', name: '我' },
          });
        } else {
          result = await postJson('md/annotations', {
            sessionId, path, op: 'create', opId: newOpId('op'),
            baseRevisionSha256: doc.revisionSha256, baseGeneration: state.data.generation,
            start: selection.start, end: selection.end, exact: selection.exact,
            body: note, author: { id: 'local', name: '我' },
          });
        }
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

    function currentReviewState() {
      const live = stateRef.current;
      const data = live && live.data;
      if (!data) return null;
      if (data.reviewState && Array.isArray(data.reviewState.sendableDraftIds)) return data.reviewState;
      return deriveReviewState(data.annotations || [], { inFlightBatches: data.inFlightBatches || [] });
    }

    function newBatchId() {
      try { return 'b_' + crypto.randomUUID().replace(/-/g, ''); }
      catch (error) { return 'b_' + Date.now().toString(16).padStart(12, '0') + Math.random().toString(16).slice(2).padEnd(20, '0').slice(0, 20); }
    }

    function requestSubmitDrafts() {
      if (busy || state.phase !== 'ok' || !state.data) return;
      const data = state.data; const doc = data.document;
      if (!doc.writeAllowed) { flash(t('notWritable')); return; }
      const rs = currentReviewState();
      const note = generalNote.trim();
      if (!rs || (rs.sendableDraftIds.length === 0 && !note)) { flash(t('emptyDraft')); return; }
      const parts = [];
      if (rs.counts.sendableQuoteComments) parts.push(`${rs.counts.sendableQuoteComments} 条原文批注`);
      if (rs.counts.sendableDocumentNotes) parts.push(`${rs.counts.sendableDocumentNotes} 条整篇附注`);
      if (note) parts.push('1 条本轮审阅说明');
      setConfirmState({
        kind: 'send', title: '发给当前 Agent',
        message: `将向当前会话发送：${parts.join(' · ') || '0 项'}。发出后会启动真实 Agent 处理本轮批注。`,
        noteText: note, annotationIds: rs.sendableDraftIds.slice(), batchId: newBatchId(),
        baseRevisionSha256: doc.revisionSha256, baseGeneration: data.generation,
      });
    }

    async function doSubmitDrafts(conf) {
      setConfirmState(null);
      if (busy || state.phase !== 'ok' || !conf) return;
      if (!beginBusy()) return;
      const note = conf.noteText || '';
      try {
        const batch = await postJson('md/batches', {
          sessionId, path, batchId: conf.batchId,
          baseRevisionSha256: conf.baseRevisionSha256, baseGeneration: conf.baseGeneration,
          annotationIds: conf.annotationIds, generalNote: note,
        });
        if (!batch.ok) {
          const error = apiError(batch);
          flash(error.code === 'stale' ? t('stale') : ('提交失败：' + error.message));
          if (error.code === 'stale') await loadDocument();
          return;
        }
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
      const rs = currentReviewState();
      if (!rs) return;
      if (rs.blockers.length > 0) {
        const bits = [];
        if (rs.counts.sendableDrafts) bits.push(`${rs.counts.sendableDrafts} 条草稿未发送`);
        if (rs.counts.staleDrafts) bits.push(`${rs.counts.staleDrafts} 条旧版草稿`);
        if (rs.counts.pendingBlocking) bits.push(`${rs.counts.pendingBlocking} 条旧版批注待核对`);
        if (rs.counts.inFlightBatches) bits.push(`${rs.counts.inFlightBatches} 个在途批次`);
        flash(bits.length ? ('不能定稿：' + bits.join('、')) : t('draftBlocksApprove'));
        return;
      }
      if (rs.counts.openSubmittedBlocking > 0) {
        setConfirmState({
          kind: 'approve-open', title: '仍有已发意见',
          message: `当前版仍有 ${rs.counts.openSubmittedBlocking} 条已发意见未处理。本次只能签收当前文本，不会把它们标为已完成。`,
          acknowledge: true,
        });
        return;
      }
      void doApprove(false);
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
        flash('已定稿通过');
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
        message: '仅隐藏会保留留痕并继续阻断定稿（仍可从待核对找回）；「放弃并移除」才会退出待核对。历史批次与回执不会被改写。',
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
        flash('已标记为已核对'); await loadDocument();
      } catch (error) { flash('标记失败：' + (error && error.message || error)); }
      finally { endBusy(); }
    }

    async function resolveAllPending() {
      if (busy || !state.data) return;
      const rs = currentReviewState();
      if (!rs || !rs.pendingBlocking || rs.pendingBlocking.length === 0) return;
      const items = rs.pendingBlocking.map(function (a) { return { id: a.id, expectedVersion: a.version }; });
      if (!beginBusy()) return;
      try {
        const result = await postJson('md/annotations', {
          sessionId, path, op: 'resolve', opId: newOpId('op-resolve-all'), items,
          baseRevisionSha256: state.data.document.revisionSha256, baseGeneration: state.data.generation,
          author: { id: 'local', name: '我' },
        });
        if (!result.ok) { const error = apiError(result); flash(error.code === 'stale' ? t('stale') : ('批量标记失败：' + error.message)); if (error.code === 'stale') await loadDocument(); return; }
        flash('已全部标记为已核对'); await loadDocument();
      } catch (error) { flash('批量标记失败：' + (error && error.message || error)); }
      finally { endBusy(); }
    }

    async function saveDocumentNote() {
      const body = docNoteBody.trim();
      if (!body) { flash('请填写整篇附注内容'); return; }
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
        setDocNoteOpen(false); setDocNoteBody(''); flash('已保存整篇附注'); await loadDocument();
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
    const annotations = data.annotations || [];
    const highlights = data.highlights || [];
    const annotationsUsable = data.annotationsState === 'available' || data.annotationsState === 'empty';
    const review = currentReviewState() || deriveReviewState(annotations, { inFlightBatches: data.inFlightBatches || [] });
    const visibleComments = annotations.filter(function (a) { return annotationVisibility(a) !== 'hidden'; });
    const hiddenPending = annotations.filter(function (a) {
      return annotationVisibility(a) === 'hidden' && a.businessStatus === 'submitted'
        && a.location && a.location.state === 'pending' && annotationDisposition(a) !== 'dismissed';
    });
    const visibleHighlights = highlights.filter(function (h) { return !h.location || h.location.state === 'bound' || h.location.state === 'pending'; });
    const quoteComments = visibleComments.filter(function (a) {
      return annotationScope(a) === 'quote' && a.location && a.location.state === 'bound';
    }).sort(function (a, b) { return ((a.origin && a.origin.start) || 0) - ((b.origin && b.origin.start) || 0); });
    const quoteNumber = {};
    quoteComments.forEach(function (a, index) { quoteNumber[a.id] = index + 1; });
    const flatMarks = [];
    for (const list of Object.values(highlightsByBlock)) for (const mark of list) flatMarks.push(mark);
    const slices = sliceBlocks(projection.blocks, flatMarks, { commentNumbers: quoteNumber });
    const slicesByBlockId = {};
    for (const slice of slices) slicesByBlockId[slice.blockId] = slice;
    fragmentIndexRef.current = buildFragmentIndex(slices);
    const docNoteCount = visibleComments.filter(function (a) { return annotationScope(a) === 'document'; }).length;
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
        style.borderLeft = '3px solid var(--dsw-alias-border-l3,#d0d7de)';
        style.paddingLeft = '10px';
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
      const style = blockOuterStyle(block, { paddingLeft: (18 + (depth - 1) * 20) + 'px' });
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
            attrs.title = '高亮标注';
          }
          node = h('mark', attrs, node);
        }
        let badges = null;
        if (seg.tailBadges.length > 0 || seg.tailOverflow > 0) {
          const children = seg.tailBadges.map(function (badge) {
            return h('span', {
              key: 'bd-' + badge.id, className: 'md-badge-num', 'data-md-decor': '1',
              'data-md-badge-id': badge.id, 'data-md-badge-number': String(badge.number ?? ''),
              title: '批注 ' + (badge.number ? ('#' + badge.number) : ''),
            }, badge.number ? ('#' + badge.number) : '#');
          });
          if (seg.tailOverflow > 0) {
            children.push(h('span', {
              key: 'overflow', className: 'md-badge-num md-badge-overflow', 'data-md-decor': '1',
              'data-md-badge-overflow': String(seg.tailOverflow),
              title: '同尾还有 ' + seg.tailOverflow + ' 条批注',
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
        if (firstHint.list && firstHint.list.depth > 1) tableStyle.marginLeft = ((firstHint.list.depth - 1) * 20) + 'px';
        if (firstHint.blockquoteDepth) { tableStyle.marginLeft = (firstHint.blockquoteDepth * 14) + 'px'; tableStyle.borderLeft = '3px solid var(--dsw-alias-border-l3,#d0d7de)'; tableStyle.paddingLeft = '10px'; }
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

    function statusText(annotation) {
      if (annotationVisibility(annotation) === 'hidden') return '已隐藏';
      const loc = annotation.location && annotation.location.state;
      if (annotation.businessStatus === 'draft') return loc === 'pending' ? '旧版草稿' : '草稿';
      if (annotation.businessStatus === 'resolved') return '已处理';
      if (annotation.businessStatus === 'submitted') return loc === 'pending' ? '待核对' : '已发给 Agent';
      return String(annotation.businessStatus || '');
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
    function onReaderMouseOver(event) {
      const target = event.target;
      const mark = target && target.closest && target.closest('mark[data-md-fragment]');
      if (!mark) return;
      const id = idFromMark(mark);
      if (id) setHoverId(id);
    }
    function onReaderMouseOut(event) {
      const target = event.target;
      const mark = target && target.closest && target.closest('mark[data-md-fragment]');
      if (!mark) return;
      const id = idFromMark(mark);
      if (!id) return;
      const related = event.relatedTarget;
      if (related && related.closest && related.closest('mark[data-md-fragment]')) return;
      setHoverId(function (prev) { return prev === id ? null : prev; });
    }
    function onReaderClick(event) {
      const target = event.target;
      if (!target || !target.closest) return;
      if (target.closest('a, button')) return;
      const mark = target.closest('mark[data-md-fragment]');
      if (!mark) return;
      const id = idFromMark(mark);
      if (!id) return;
      setHoverId(id);
      const root = rootRef.current;
      if (!root) return;
      const card = Array.from(root.querySelectorAll('[data-md-card-id]')).find(function (node) { return node.getAttribute('data-md-card-id') === id; });
      if (card && card.scrollIntoView) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    let docNoteForm = null;
    if (docNoteOpen) {
      docNoteForm = h('div', { className: 'md-card', 'data-md-docnote-form': '' },
        h('div', { className: 'md-card-meta' }, h('span', { className: 'md-badge' }, '整篇附注')),
        h('textarea', { 'data-md-docnote-input': '', value: docNoteBody, placeholder: '写下不关联具体原文的整篇附注…', onChange: function (event) { setDocNoteBody(event.target.value); } }),
        h('div', { className: 'md-card-actions' },
          h('button', { type: 'button', 'data-md-action': 'save-docnote', disabled: busy, onClick: saveDocumentNote }, '保存附注'),
          h('button', { type: 'button', 'data-md-action': 'cancel-docnote', onClick: function () { setDocNoteOpen(false); setDocNoteBody(''); } }, t('cancel'))));
    }

    const annotationCards = visibleComments.slice().sort(function (a, b) {
      const as = annotationScope(a) === 'quote' ? ((a.origin && a.origin.start) || 0) : -1;
      const bs = annotationScope(b) === 'quote' ? ((b.origin && b.origin.start) || 0) : -1;
      return as - bs;
    }).map(function (annotation) {
      const loc = annotation.location && annotation.location.state || 'bound';
      const scope = annotationScope(annotation);
      const isDoc = scope === 'document';
      const isDraft = annotation.businessStatus === 'draft';
      const status = statusText(annotation);
      const badgeText = isDoc ? '整篇附注' : (quoteNumber[annotation.id] ? ('#' + quoteNumber[annotation.id]) : '引文');
      const editing = editingId === annotation.id;
      const actions = [];
      if (!editing) {
        if (isDraft) {
          actions.push(h('button', { key: 'edit', type: 'button', 'data-md-action': 'edit-annotation', onClick: function (event) { event.stopPropagation(); startEdit(annotation); } }, '编辑'));
        }
        if (annotation.businessStatus === 'submitted' && (loc === 'pending' || loc === 'bound')) {
          actions.push(h('button', { key: 'resolve', type: 'button', 'data-md-action': 'resolve-annotation', disabled: busy, onClick: function (event) { event.stopPropagation(); resolveOne(annotation); } }, '已处理'));
        }
        actions.push(h('button', { key: 'delete', type: 'button', 'data-md-action': 'delete-annotation', disabled: busy, onClick: function (event) { event.stopPropagation(); requestDelete(annotation); } }, isDraft ? '删除' : '移除'));
      }
      let bodyNode;
      if (editing) {
        bodyNode = h('div', { className: 'md-card-editing' },
          h('textarea', { 'data-md-edit-input': '', value: editBody, onChange: function (event) { setEditBody(event.target.value); } }),
          h('div', { className: 'md-card-actions' },
            h('button', { type: 'button', 'data-md-action': 'save-edit', disabled: busy, onClick: function (event) { event.stopPropagation(); saveEdit(annotation); } }, '保存修改'),
            h('button', { type: 'button', 'data-md-action': 'cancel-edit', onClick: function (event) { event.stopPropagation(); setEditingId(null); setEditBody(''); } }, t('cancel'))));
      } else {
        bodyNode = h('div', { className: 'md-card-body' }, annotation.body || '');
      }
      return h('div', {
        key: annotation.id, className: 'md-card', 'data-md-annotation-card': '', 'data-annotation-id': annotation.id, 'data-md-card-id': annotation.id,
        'data-annotation-scope': scope, 'data-location-state': loc, 'data-business-status': annotation.businessStatus || 'draft',
        'data-status-label': status, 'data-highlighted': hoverId === annotation.id ? '1' : '0',
        onMouseEnter: function () { setHoverId(annotation.id); },
        onMouseLeave: function () { setHoverId(function (prev) { return prev === annotation.id ? null : prev; }); },
        onClick: function () { focusAnnotation(annotation.id); },
      },
        h('div', { className: 'md-card-meta' },
          h('span', { className: 'md-badge' }, badgeText),
          h('span', { className: 'md-badge' }, status)),
        isDoc ? h('div', { className: 'md-card-exact' }, '整篇附注（不关联原文）') : h('div', { className: 'md-card-exact' }, annotation.origin ? annotation.origin.exact : ''),
        bodyNode,
        editing ? null : h('div', { className: 'md-card-actions' }, actions));
    });

    const highlightCards = visibleHighlights.map(function (highlight) {
      const st = highlight.location && highlight.location.state === 'pending' ? '待核对' : '标注';
      return h('div', {
        key: highlight.id, className: 'md-card', 'data-highlight-card': '', 'data-highlight-id': highlight.id, 'data-md-card-id': highlight.id,
        'data-kind': 'highlight', 'data-location-state': highlight.location && highlight.location.state || 'bound',
        'data-highlighted': hoverId === highlight.id ? '1' : '0',
        onMouseEnter: function () { setHoverId(highlight.id); },
        onMouseLeave: function () { setHoverId(function (prev) { return prev === highlight.id ? null : prev; }); },
        onClick: function () { setHoverId(highlight.id); focusAnnotation(highlight.id); },
      },
        h('div', { className: 'md-card-meta' }, h('span', { className: 'md-badge' }, '高亮'), h('span', { className: 'md-badge' }, st)),
        h('div', { className: 'md-card-exact' }, highlight.origin ? highlight.origin.exact : ''),
        h('div', { className: 'md-card-actions' },
          h('button', { type: 'button', 'data-md-action': 'promote-highlight', disabled: busy || !annotationsUsable, onClick: function (event) { event.stopPropagation(); promoteHighlight(highlight); } }, '转为批注'),
          h('button', { type: 'button', 'data-md-action': 'cancel-highlight', disabled: busy, onClick: function (event) { event.stopPropagation(); cancelHighlight(highlight); } }, '取消标注')));
    });

    const side = h('aside', { className: 'md-side', 'data-md-side': '' },
      h('div', { className: 'md-side-title', style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
        h('span', null, t('review') + '（' + visibleComments.length + '）'),
        h('button', { type: 'button', className: 'md-btn', 'data-md-action': 'add-from-selection', onMouseDown: function (event) { event.preventDefault(); }, onClick: openContextFromExplicitSelection }, '添加批注（当前选区）'),
        h('button', { type: 'button', className: 'md-btn', 'data-md-action': 'add-document-note', onClick: function () { setDocNoteOpen(!docNoteOpen); setDocNoteBody(''); } }, '+ 整篇附注')),
      h('div', { className: 'md-highlight-note', style: { marginBottom: '8px' } }, '选中正文后右键（或 ⌘/Ctrl+Shift+M / 侧栏「添加批注（当前选区）」）：添加批注 / 高亮标注 / 复制。选中不再自动弹框。'),
      docNoteForm,
      visibleComments.length === 0 ? h('div', { className: 'md-badge' }, '还没有批注。选中正文后右键添加批注或高亮。') : annotationCards,
      hiddenPending.length > 0 ? h('div', { className: 'md-side-group' }, '已隐藏待核对（' + hiddenPending.length + '）') : null,
      hiddenPending.length > 0 ? hiddenPending.map(function (a) {
        return h('div', { key: a.id, className: 'md-card', 'data-hidden-pending-card': '', 'data-annotation-id': a.id },
          h('div', { className: 'md-card-meta' }, h('span', { className: 'md-card-body' }, '该批注已隐藏，仍阻断定稿；可在「全部标为已核对」中核销。')));
      }) : null,
      visibleHighlights.length > 0 ? h('div', { className: 'md-side-group' }, '高亮标注（' + visibleHighlights.length + '，永不发给 Agent）') : null,
      highlightCards);

    const autos = autoUpdatedRef.current === documentInfo.revisionSha256;
    const notices = [];
    const bannerActions = [];
    if (!documentInfo.writeAllowed) notices.push(t('outside'));
    if (!annotationsUsable) notices.push(t('unavailable'));
    if (data.annotationsError) notices.push(data.annotationsError);
    if (data.batchesAudit && data.batchesAudit.tornTail) notices.push('存在损坏的批次事件尾行，请先恢复对账');
    if (review.counts.staleDrafts) notices.push(review.counts.staleDrafts + ' 条旧版草稿未发送（不会自动重绑到新版）');
    if (review.counts.inFlightBatches) notices.push(review.counts.inFlightBatches + ' 个批次在途，等待回执');
    if (review.counts.pendingBlocking) {
      notices.push((autos ? '文档已自动更新至新版（无需手动刷新）· ' : '') + review.counts.pendingBlocking + ' 条旧版批注待核对');
      bannerActions.push(h('button', { type: 'button', className: 'md-btn', 'data-md-action': 'resolve-all', disabled: busy, onClick: resolveAllPending }, '全部标为已核对'));
    }
    if (review.counts.pendingBlocking === 0 && data.approval) notices.push('当前版已定稿（' + String(data.approval.approvedAt || '').slice(0, 19).replace('T', ' ') + '）');

    const topbar = h('div', { className: 'md-top' },
      h('span', { className: 'md-path', title: documentInfo.displayPath || documentInfo.workspaceRelPath || path }, basename(path)),
      h('button', { type: 'button', className: 'md-debug-btn', 'data-md-action': 'toggle-info', 'aria-label': '版本信息', 'aria-expanded': infoOpen ? 'true' : 'false', onClick: function () { setInfoOpen(!infoOpen); } }, 'ⓘ'),
      h('button', { type: 'button', className: 'md-btn', 'data-md-action': 'toggle-toc', onClick: function () { setTocOpen(!tocOpen); } }, tocOpen ? t('tocToggle') : t('tocShow')),
      sidebarFullscreen
        ? h('button', { type: 'button', className: 'md-btn', 'data-md-action': 'exit-fullscreen', onClick: exitFullscreen }, t('exitFullscreen'))
        : h('button', { type: 'button', className: 'md-btn', 'data-md-action': 'enter-fullscreen', onClick: enterFullscreen }, t('fullscreen')),
      h('button', {
        type: 'button', className: 'md-btn', 'data-md-action': 'approve',
        disabled: busy || !documentInfo.writeAllowed || !annotationsUsable || !!data.approval,
        'data-approval-state': data.approval ? 'current' : 'none',
        title: '本地签收当前版本并留痕，不向 Agent 发送任何消息；文档改动后自动失效',
        onClick: requestApprove,
      }, data.approval ? t('alreadyApproved') : t('approve')));
    const infoPop = infoOpen ? h('div', { className: 'md-info-pop', 'data-md-info-pop': '' },
      h('span', { 'data-md-revision': documentInfo.revisionSha256 }, 'rev ' + documentInfo.revisionSha256.slice(0, 8)),
      h('span', { 'data-md-projection-version': projection.projectionVersion }, projection.projectionVersion),
      h('span', { 'data-md-state': data.annotationsState, 'data-md-generation': String(data.generation ?? '') }, data.annotationsState + ' · gen ' + String(data.generation ?? '')),
      h('span', { 'data-md-review-epoch': String(data.reviewEpoch ?? '') }, 'reviewEpoch ' + String(data.reviewEpoch ?? '')),
      h('span', null, '批注 ' + review.counts.visibleComments + ' · 高亮 ' + visibleHighlights.length)) : null;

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

    let bubble = null;
    if (selection) {
      const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1200;
      const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 900;
      const left = Math.max(8, Math.min(selection.rect.left, viewportWidth - 340));
      const top = Math.max(8, Math.min(selection.rect.bottom + 8, viewportHeight - 190));
      bubble = h('div', { className: 'md-bubble', 'data-md-selection-bubble': '', 'data-md-selection-mode': selection.highlightId ? 'promote-highlight' : 'annotation', style: { left: left + 'px', top: top + 'px' } },
        h('div', { style: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary,#59636e)', marginBottom: '4px' } }, (selection.highlightId ? '转为批注：' : '引用：') + selection.exact.slice(0, 80)),
        h('textarea', {
          'data-md-selection-note': '', value: selectionNote, placeholder: selection.highlightId ? '填写批注意见…' : '写入批注…',
          onChange: function (event) { setSelectionNote(event.target.value); },
        }),
        h('div', { className: 'md-bubble-row' },
          h('button', { type: 'button', className: 'md-btn', 'data-md-action': 'cancel-selection', onClick: function () { setSelection(null); setSelectionNote(''); clearBrowserSelection(); } }, t('cancel')),
          h('button', { type: 'button', className: 'md-btn md-primary', 'data-md-action': 'save-selection', disabled: busy, onClick: saveSelectionAnnotation }, selection.highlightId ? '转为批注' : t('save'))));
    }

    let contextNode = null;
    if (contextMenu) {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
      const canAnchor = !!(contextMenu.writable && contextMenu.canAnchor);
      contextNode = h('div', { className: 'md-ctx-menu', 'data-md-context-menu': '', role: 'menu', style: { left: Math.max(8, Math.min(contextMenu.x, vw - 214)) + 'px', top: Math.max(8, Math.min(contextMenu.y, vh - 150)) + 'px' } },
        h('button', { type: 'button', role: 'menuitem', 'data-md-action': 'ctx-annotate', disabled: !canAnchor || busy, title: contextMenu.anchorError ? ('当前选区无法建立锚点：' + contextMenu.anchorError) : '', onClick: annotateFromContext }, '添加批注　⌘/Ctrl+Shift+M'),
        h('button', { type: 'button', role: 'menuitem', 'data-md-action': 'ctx-highlight', disabled: !canAnchor || busy, onClick: highlightFromContext }, '高亮标注'),
        h('hr', null),
        h('button', { type: 'button', role: 'menuitem', 'data-md-action': 'ctx-copy', onClick: copyFromContext }, '复制'));
    }

    let confirmNode = null;
    if (confirmState) {
      const actions = [];
      if (confirmState.kind === 'send') {
        actions.push(h('button', { key: 'cancel', type: 'button', className: 'md-btn', 'data-md-action': 'cancel-confirm', onClick: function () { setConfirmState(null); } }, t('cancel')));
        actions.push(h('button', { key: 'ok', type: 'button', className: 'md-btn md-primary', 'data-md-action': 'confirm-send', onClick: function () { void doSubmitDrafts(confirmState); } }, '确认发给 Agent'));
      } else if (confirmState.kind === 'approve-open') {
        actions.push(h('button', { key: 'cancel', type: 'button', className: 'md-btn', 'data-md-action': 'cancel-confirm', onClick: function () { setConfirmState(null); } }, t('cancel')));
        actions.push(h('button', { key: 'ok', type: 'button', className: 'md-btn md-primary', 'data-md-action': 'confirm-approve', onClick: function () { void doApprove(true); } }, '仅签收当前文本'));
      } else if (confirmState.kind === 'delete') {
        actions.push(h('button', { key: 'cancel', type: 'button', className: 'md-btn', 'data-md-action': 'cancel-confirm', onClick: function () { setConfirmState(null); } }, t('cancel')));
        if (confirmState.annotation && (confirmState.annotation.businessStatus === 'submitted' || confirmState.annotation.businessStatus === 'pending')) {
          actions.push(h('button', { key: 'hide', type: 'button', className: 'md-btn', 'data-md-action': 'confirm-delete-hide', onClick: function () { void doDelete(confirmState.annotation, null); } }, '仅隐藏（仍阻断）'));
          actions.push(h('button', { key: 'dismiss', type: 'button', className: 'md-btn md-primary', 'data-md-action': 'confirm-delete-dismiss', onClick: function () { void doDelete(confirmState.annotation, 'dismissed'); } }, '放弃并移除'));
        }
      }
      confirmNode = h('div', { className: 'md-confirm', 'data-md-confirm': confirmState.kind, role: 'dialog', 'aria-modal': 'true' },
        h('h4', null, confirmState.title || '确认'), h('p', null, confirmState.message || ''),
        h('div', { className: 'md-confirm-actions' }, actions));
    }

    const bottomText = (review.counts.sendableDrafts || generalNote.trim())
      ? ('待发送：' + review.counts.sendableQuoteComments + ' 条原文批注 · ' + review.counts.sendableDocumentNotes + ' 条整篇附注' + (generalNote.trim() ? ' · 1 条审阅说明' : ''))
      : '暂无待发送项';
    const bottom = h('div', { className: 'md-bottom', 'data-md-bottom': '' },
      h('span', { className: 'md-count', 'data-md-pending-count': String(review.counts.sendableDrafts) }, bottomText),
      h('textarea', {
        'data-md-general-note': '', value: generalNote, placeholder: t('notePlaceholder'),
        onChange: function (event) { setGeneralNote(event.target.value); }, maxLength: 4000,
      }),
      h('button', {
        type: 'button', className: 'md-btn md-primary', 'data-md-action': 'submit',
        disabled: busy || !documentInfo.writeAllowed || !annotationsUsable || (review.counts.sendableDrafts === 0 && !generalNote.trim()),
        onClick: requestSubmitDrafts,
      }, busy ? t('sending') : t('submit')));

    return h('div', {
      'data-artifact-md-root': '', 'data-artifact-md-ready': '1', ref: rootRef,
      'data-artifact-md-fullscreen': sidebarFullscreen ? '1' : '0',
      'data-md-doc-id': documentInfo.docId, 'data-md-revision': documentInfo.revisionSha256,
      'data-md-generation': String(data.generation ?? ''),
      'data-md-projection-version': projection.projectionVersion,
      'data-md-state': data.annotationsState,
      'data-md-review-epoch': String(data.reviewEpoch ?? ''),
      'data-md-approval': data.approval ? 'current' : 'none',
      onPointerDownCapture: function () { activeReaderId = instanceId; },
    },
      topbar,
      infoPop,
      notices.length > 0 ? h('div', { className: 'md-banner', 'data-md-banner': '' }, h('span', null, notices.join(' · ')), bannerActions.length ? h('span', { className: 'md-banner-actions' }, bannerActions) : null) : null,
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

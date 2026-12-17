/**
 * Phase 1B — current/history derivation, zero manual resolution, last-unsent
 * carryover, conversation payloads, highlight sharing, and manual batching.
 */
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const work = await mkdtemp(join(tmpdir(), 'wb-md-phase1b-'));
process.env.ARTIFACT_WORKBENCH_STORAGE = join(work, 'storage');
if (!process.env.DSH_RESOURCES) process.env.DSH_RESOURCES = '/Applications/DeepSeek Harness.app/Contents/Resources';
const workspace = join(work, 'workspace');
await mkdir(workspace, { recursive: true });
const store = await import('../lib/markdown/store.mjs');
const projection = await import('../src/client/markdown/projection.js');
const { deriveReviewView, describeSignoffBlockers } = await import('../src/client/markdown/review-view.js');
const { MENU_ITEMS, conversationPrompt, conversationSummary, highlightDigest } = await import('../src/client/markdown/context-menu.js');
const { selectedDraftIds, selectionGuard, selectedHighlights, captureUnsentInputs, readUnsent, appendUnsent, dropUnsent, unsentStorageKey, oldVersionBody } = await import('../src/client/markdown/send-flow.js');

let passed = 0;
const ok = (name) => { passed += 1; console.log('[ok] ' + name); };
let seq = 0;
const opid = (prefix) => prefix + '-' + (++seq);
const ws = (name) => join(workspace, name);
async function mkdoc(name, text) { const file = ws(name); await writeFile(file, text, 'utf8'); return file; }
async function load(file) {
  const r = await store.loadMarkdownDocument(file, { writeAllowed: true, workspaceRelPath: file.slice(workspace.length + 1) });
  assert.equal(r.ok, true, r.code || 'load failed');
  return r.document;
}
const author = { id: 'local', name: 'Tester' };

try {
  // 1) 12 sent comments followed by a version change: zero manual resolution.
  const paragraphs = Array.from({ length: 12 }, (_, i) => '原文片段' + String(i).padStart(2, '0') + '：这里需要补充负责人和完成时间。').join('\n\n');
  const original = '# 连续改稿\n\n' + paragraphs + '\n';
  const file = await mkdoc('zero-resolve.md', original);
  for (let i = 0; i < 12; i += 1) {
    const doc = await load(file);
    const needle = '原文片段' + String(i).padStart(2, '0');
    const start = doc.projection.T.indexOf(needle);
    assert.ok(start >= 0);
    const gen = (await store.getMarkdownAnnotations(doc)).generation;
    await store.mutateMarkdownAnnotations(doc, {
      op: 'create', opId: opid('create'), baseRevisionSha256: doc.revisionSha256, baseGeneration: gen,
      start, end: start + projection.codePointLength(needle), body: '第 ' + i + ' 条意见', author,
    });
  }
  let doc = await load(file);
  let data = await store.getMarkdownReviewData(doc);
  assert.equal(data.reviewState.sendableDraftIds.length, 12);
  const batch = await store.createMarkdownBatch(doc, {
    baseRevisionSha256: doc.revisionSha256, baseGeneration: data.generation,
    annotationIds: data.reviewState.sendableDraftIds, generalNote: '本轮说明',
  });
  await store.recordMarkdownReceipt(doc, { batchId: batch.batchId, type: 'dispatching' });
  await store.recordMarkdownReceipt(await load(file), { batchId: batch.batchId, type: 'accepted', requestId: 'req-phase1b' });
  doc = await load(file);
  data = await store.getMarkdownReviewData(doc);
  let view = deriveReviewView(data);
  assert.equal(view.counts.current, 12, '12 current-version sent items stay in current');
  assert.equal(view.counts.history, 0);
  assert.equal(view.currentSent.length, 12);
  assert.equal(view.sendableDraftIds.length, 0, 'already-sent items are not selected to send again');

  const sidecar = join(ws('zero-resolve.md') + '.workbench', 'annotations.json');
  const beforeSwitch = await readFile(sidecar, 'utf8');
  await writeFile(file, '# 新版本\n\n' + paragraphs + '\n', 'utf8');
  doc = await load(file);
  data = await store.getMarkdownReviewData(doc);
  const beforeView = JSON.stringify(data.annotations.map((a) => ({ id: a.id, status: a.businessStatus, origin: a.origin, location: a.location })));
  view = deriveReviewView(data);
  assert.equal(view.counts.current, 0, 'after a version change only history remains visible');
  assert.equal(view.counts.history, 12, '12 old sent comments go to history with no click');
  assert.equal(view.historySent.length, 12);
  assert.equal(view.currentDrafts.length, 0);
  assert.equal(view.currentSent.length, 0);
  assert.equal(view.sendableDraftIds.length, 0);
  const again = deriveReviewView(data);
  assert.equal(again.counts.history, 12);
  assert.equal(JSON.stringify(data.annotations.map((a) => ({ id: a.id, status: a.businessStatus, origin: a.origin, location: a.location }))), beforeView, 'view derivation never rewrites records/origins');
  assert.equal(await readFile(sidecar, 'utf8'), beforeSwitch, 'tab/view derivation writes nothing to the sidecar');
  assert.ok(view.review.blockers.includes('pending-reviews'), 'history is still visible to sign-off as a blocker; no auto-resolution occurred');
  assert.equal(view.historySent.every((a) => a.businessStatus === 'submitted'), true);
  ok('1B-1 12 条已发换版：当前 0 / 历史 12；零 resolve/hide/origin 改写、零侧车写入');

  // Real component render with a version-changed document: Current 0 / History 12,
  // no mark/badge use for the old anchors, tab switch is a pure state change.
  {
    const { createMarkdownModule } = await import('../src/client/markdown/index.js');
    const hookStates = []; let cursor = 0; let stateIdx = -1; let Captured = null;
    const fakeReact = {
      Fragment: Symbol.for('md.fragment'),
      createElement: function (type, props) { const children = Array.prototype.slice.call(arguments, 2); return { type, props: Object.assign({}, props || {}, { children: children.length <= 1 ? children[0] : children }) }; },
      useState: function (init) { const i = cursor++; if (!(i in hookStates)) hookStates[i] = typeof init === 'function' ? init() : init; if (init && typeof init === 'object' && 'phase' in init) stateIdx = i; return [hookStates[i], function (v) { hookStates[i] = typeof v === 'function' ? v(hookStates[i]) : v; }]; },
      useRef: function (init) { const i = cursor++; if (!(i in hookStates)) hookStates[i] = { current: init }; return hookStates[i]; },
      useMemo: function (fn) { cursor += 1; return fn(); },
      useCallback: function (fn) { cursor += 1; return fn; },
      useEffect: function () { cursor += 1; },
    };
    const mod = createMarkdownModule(function (name) { if (name === 'react') return fakeReact; throw new Error('unexpected ' + name); });
    mod.apply({ sidebarRight: {}, sessions: {}, effect: function (fn) { return fn(); }, documentPreviews: { register: function () { return function () {}; } }, slots: { inject: function (_n, cb) { cb(); return function () {}; }, register: function (_m, c) { Captured = c; return function () {}; } } });
    const dataView = {
      document: { docId: doc.docId, sessionId: doc.sessionId, workspaceRelPath: doc.workspaceRelPath, displayPath: doc.workspaceRelPath, byteLength: doc.byteLength, revisionSha256: doc.revisionSha256, projectionVersion: doc.projectionVersion, projectionSha256: doc.projectionSha256, editable: false, annotatable: true, writeAllowed: true },
      projection: doc.projection, ...data, images: [],
    };
    const collect = (node, out) => {
      out = out || [];
      if (node === null || node === undefined || typeof node === 'boolean') return out;
      if (Array.isArray(node)) { for (const c of node) collect(c, out); return out; }
      if (typeof node === 'object' && node.props) { out.push(node); collect(node.props.children, out); }
      return out;
    };
    const actionOf = (tree, action) => collect(tree).find((n) => n.type === 'button' && n.props && n.props['data-md-action'] === action);
    cursor = 0; Captured({ resourceAddress: file, sessionId: 'phase1b-session' });
    hookStates[stateIdx] = { phase: 'ok', data: dataView, error: null };
    cursor = 0; let tree = Captured({ resourceAddress: file, sessionId: 'phase1b-session' });
    let json = JSON.stringify(tree);
    assert.ok(json.includes('当前 0') && json.includes('历史 12'));
    assert.equal(json.includes('data-md-fragment'), false, 'old anchors draw no marks or badges in the current body');
    assert.equal(describeSignoffBlockers(deriveReviewView(data)).length > 0, true);
    const before = await readFile(sidecar, 'utf8');
    const approveBtn = actionOf(tree, 'approve');
    assert.ok(approveBtn && approveBtn.props.disabled === false, 'sign-off entry stays active in ⓘ so it can explain blockers');
    approveBtn.props.onClick();
    cursor = 0; let blockedTree = Captured({ resourceAddress: file, sessionId: 'phase1b-session' });
    const blockedJson = JSON.stringify(blockedTree);
    assert.ok(blockedJson.includes('approve-blocked') && blockedJson.includes('旧版已发意见未处理'));
    assert.equal(blockedJson.includes('confirm-approve'), false, 'blocked sign-off offers no auto approve/resolve');
    assert.equal(await readFile(sidecar, 'utf8'), before);
    actionOf(blockedTree, 'cancel-confirm').props.onClick();
    cursor = 0; tree = Captured({ resourceAddress: file, sessionId: 'phase1b-session' });
    const histBtn = actionOf(tree, 'view-history');
    assert.ok(histBtn, 'history tab appears because history is non-empty');
    histBtn.props.onClick();
    cursor = 0; tree = Captured({ resourceAddress: file, sessionId: 'phase1b-session' });
    json = JSON.stringify(tree);
    assert.ok(json.includes('已发 · 旧版') && json.includes('again-annotation'));
    assert.equal(json.includes('data-md-fragment'), false, 'history view still draws no old mark');
    assert.equal(await readFile(sidecar, 'utf8'), before, 'switching to History writes nothing');
    assert.equal(actionOf(tree, 'view-history').props['aria-pressed'], 'true');
    assert.equal(actionOf(tree, 'view-current').props['aria-pressed'], 'false');
    void actionOf(tree, 'resolve-all');
    assert.equal(json.includes('resolve-all'), false, 'no bulk resolution action exists');
    ok('1B-6 真实组件：换版后当前 0/历史 12，正文零旧角标，切历史零写副作用');
  }

  // 2) Old draft + unsent input survive as 「上次没发」, unchecked by default.
  const draftFile = await mkdoc('last-unsent.md', '# 旧草稿\n\n这一段还需要补充负责人。\n');
  let draftDoc = await load(draftFile);
  let draftState = await store.getMarkdownAnnotations(draftDoc);
  const needle = '这一段还需要补充负责人';
  const start = draftDoc.projection.T.indexOf(needle);
  await store.mutateMarkdownAnnotations(draftDoc, {
    op: 'create', opId: opid('old-draft'), baseRevisionSha256: draftDoc.revisionSha256, baseGeneration: draftState.generation,
    start, end: start + projection.codePointLength(needle), body: '旧版未发草稿：请补负责人', author,
  });
  const draftDocA = await load(draftFile);
  await writeFile(draftFile, '# 新版\n\n' + '# 旧草稿\n\n这一段还需要补充负责人。\n', 'utf8');
  draftDoc = await load(draftFile);
  const draftData = await store.getMarkdownReviewData(draftDoc);
  let draftView = deriveReviewView(draftData);
  assert.equal(draftView.counts.lastUnsent, 1);
  assert.equal(draftView.lastUnsentDrafts[0].body, '旧版未发草稿：请补负责人');
  assert.equal(draftView.sendableDraftIds.length, 0, 'old draft is never default-selected or sendable');
  assert.equal(selectedDraftIds(draftView, {}).length, 0);
  assert.equal(draftView.counts.current, 1, 'the last-unsent list is visible in Current');
  const unsent = captureUnsentInputs({ revisionSha256: draftDocA.revisionSha256, generalNote: '换版前写的本轮说明', selectionNote: '选段意见', selectionExact: '这一段', docNoteBody: '整篇意见', editingBody: '编辑中的文字' });
  assert.equal(unsent.length, 4);
  const storage = new Map();
  const fakeStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) };
  const key = unsentStorageKey('s1', draftDoc.docId);
  appendUnsent(fakeStorage, key, unsent); appendUnsent(fakeStorage, key, unsent);
  assert.equal(readUnsent(fakeStorage, key).length, 4, 'append dedupes by id');
  dropUnsent(fakeStorage, key, [unsent[0].id]);
  assert.equal(readUnsent(fakeStorage, key).length, 3);
  draftView = deriveReviewView(draftData, { carryover: readUnsent(fakeStorage, key) });
  assert.equal(draftView.counts.lastUnsent, 4);
  assert.equal(draftView.counts.current, 4);
  assert.equal(oldVersionBody('旧意见'), '来自旧版：\n旧意见');
  const sidebar = await readFile(new URL('../src/client/markdown/sidebar.js', import.meta.url), 'utf8');
  assert.ok(sidebar.includes("'reselect-stale'") && sidebar.includes("'copy-as-document'") && sidebar.includes("'discard-stale'"));
  assert.ok(sidebar.includes('上次没发'));
  const { renderSidebar } = await import('../src/client/markdown/sidebar.js');
  const fakeH = function (type, props) { return { type, props: Object.assign({}, props || {}, { children: Array.prototype.slice.call(arguments, 2) }) }; };
  const noop = function () {};
  const sideTree = renderSidebar(fakeH, { view: draftView, activeView: 'current', busy: false, editingId: null, editBody: '', draftChecks: {}, highlightChecks: {}, hoverId: null, quoteNumber: {}, checkedHighlights: [], docNoteOpen: false, docNoteBody: '',
    setViewTab: noop, setHoverId: noop, startEdit: noop, saveEdit: noop, setEditingId: noop, setEditBody: noop, requestDelete: noop, requestAgain: noop, resolveOne: noop, reselectItem: noop, copyAsDocumentDraft: noop,
    doDelete: noop, discardCarryover: noop, focusAnnotation: noop, toggleDraftCheck: noop, toggleHighlightCheck: noop, cancelHighlight: noop, openContextFromExplicitSelection: noop, openHighlightPreview: noop,
    setDocNoteOpen: noop, setDocNoteBody: noop, saveDocumentNote: noop, t: (key) => key });
  const sideJson = JSON.stringify(sideTree);
  assert.ok(sideJson.includes('上次没发') && sideJson.includes('reselect-stale') && sideJson.includes('carry-reselect'));
  assert.ok(sideJson.includes('copy-as-document') && sideJson.includes('discard-stale') && sideJson.includes('carry-discard'));
  ok('1B-2 旧草稿和换版输入进入「上次没发」：不丢、不默认勾选，支持重选/复制整篇/放弃');

  // 3) Conversation templates: filename + exact quote only; no full text/path, no send.
  const ex = conversationPrompt('这一段是要解释的原文', '/private/secret/plan.md', 'explain');
  assert.ok(ex.includes('这一段是要解释的原文') && ex.includes('plan.md'));
  assert.equal(ex.includes('/private'), false, 'only the bare filename is included');
  assert.ok(ex.includes('只回答问题，不修改文件'));
  const tr = conversationPrompt('hello', 'plan.md', 'translate');
  assert.ok(tr.includes('翻成中文') && tr.includes('hello'));
  const plain = conversationPrompt('hello', 'plan.md', 'plain');
  assert.equal(plain.includes('全文'), false);
  const menu = await readFile(new URL('../src/client/markdown/context-menu.js', import.meta.url), 'utf8');
  assert.ok(menu.includes('通俗解释') && menu.includes('翻成中文') && menu.includes('加入对话'));
  assert.equal(/postJson|md\/batches|beginSubmission|fetch\(/.test(menu), false, 'learning actions contain no send/batch path');
  assert.equal(MENU_ITEMS.some((x) => x.action === 'ctx-explain'), true);
  assert.deepEqual(conversationSummary('plan.md', 'explain', '原文'), { label: '通俗解释 · plan.md', title: 'plan.md', detail: '所选原文', body: '原文' });
  ok('1B-3 加入对话/通俗解释/翻成中文：只带文件名与所选引文，无绝对路径、无发送、无批次');

  // 4) Checked highlight sharing is read-only; the originals remain.
  const hlFile = await mkdoc('highlight-share.md', '# 重点\n\n这是值得记住的一段原文。\n\n另一段重点。\n');
  let hlDoc = await load(hlFile);
  const hlText = hlDoc.projection.T;
  const hlStart = hlText.indexOf('这是值得记住的一段原文');
  const hlState = await store.getMarkdownHighlights(hlDoc);
  await store.mutateMarkdownHighlights(hlDoc, {
    op: 'create', opId: opid('hl'), baseRevisionSha256: hlDoc.revisionSha256, baseGeneration: hlState.generation,
    start: hlStart, end: hlStart + projection.codePointLength('这是值得记住的一段原文'), exact: '这是值得记住的一段原文',
  });
  hlDoc = await load(hlFile);
  const hlData = await store.getMarkdownReviewData(hlDoc);
  const hlView = deriveReviewView(hlData);
  assert.equal(hlView.currentHighlights.length, 1);
  assert.equal(hlView.counts.current, 1);
  assert.equal(hlView.sendableDraftIds.length, 0, 'highlights never enter the send count');
  const highlight = hlView.currentHighlights[0];
  assert.equal(selectedHighlights(hlView.currentHighlights, {}).length, 0);
  const picked = selectedHighlights(hlView.currentHighlights, { [highlight.id]: true });
  assert.equal(picked.length, 1);
  const digest = highlightDigest(picked, '/private/secret/highlight-share.md');
  assert.ok(digest.includes('这是值得记住的一段原文') && digest.includes('highlight-share.md'));
  assert.equal(digest.includes('/private'), false);
  assert.equal((await store.getMarkdownHighlights(hlDoc)).highlights.length, 1, 'sharing selection must not delete the highlight');
  assert.equal((await store.getMarkdownReviewData(hlDoc)).highlights.length, 1);
  assert.equal(hlView.currentDrafts.length, 0, 'learning selection creates no modification draft');
  ok('1B-4 勾选高亮 → 整理预览：不删高亮、不转入修改稿、不计发送数');

  // 5) Manual batching: default selects all sendable; unticking enables the 50 cap.
  const many = { sendableDraftIds: Array.from({ length: 51 }, (_, i) => 'd' + i) };
  assert.equal(selectedDraftIds(many, {}).length, 51);
  assert.ok(selectionGuard(selectedDraftIds(many, {})));
  assert.ok(selectionGuard(selectedDraftIds(many, { d0: false })) === '');
  assert.equal(selectedDraftIds(many, { d0: false, d1: false }).length, 49);
  assert.ok(selectionGuard([]).length > 0);
  assert.equal(selectedDraftIds({ sendableDraftIds: ['d0'] }, { d0: false }).length, 0);
  assert.equal(selectionGuard(Array.from({ length: 50 }, (_, i) => 'x' + i)), '');
  ok('1B-5 手选拆批：仅可发草稿默认勾选，取消一条可从 51→50；不可发/高亮永不进入发送集合');

  console.log('ALL PHASE 1B UNIT TESTS PASSED (' + passed + ' checks)');
} finally {
  await rm(work, { recursive: true, force: true });
}

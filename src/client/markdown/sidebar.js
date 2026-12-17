import { annotationScope } from './review-state.js';
/** Phase 1B sidebar renderer: current/history lists, last-unsent inputs and highlights. */
export function renderSidebar(h, ctx) {
  const { view, activeView, busy, editingId, editBody, draftChecks, highlightChecks, hoverId, quoteNumber, checkedHighlights, docNoteOpen, docNoteBody,
    setViewTab, setHoverId, startEdit, saveEdit, setEditingId, setEditBody, requestDelete, requestAgain, resolveOne, reselectItem, copyAsDocumentDraft,
    doDelete, focusAnnotation, toggleDraftCheck, toggleHighlightCheck, cancelHighlight, openContextFromExplicitSelection, openHighlightPreview,
    setDocNoteOpen, setDocNoteBody, saveDocumentNote, discardCarryover, t } = ctx;
    let docNoteForm = null;
    if (docNoteOpen) {
      docNoteForm = h('div', { className: 'md-card', 'data-md-docnote-form': '' },
        h('div', { className: 'md-card-meta' }, h('span', { className: 'md-badge' }, '整篇修改意见')),
        h('textarea', { className: 'md-input', 'data-md-docnote-input': '', value: docNoteBody, placeholder: '写下不关联具体原文的整篇修改意见…', onChange: function (event) { setDocNoteBody(event.target.value); } }),
        h('div', { className: 'md-card-actions' },
          h('button', { type: 'button', 'data-md-action': 'save-docnote', disabled: busy, onClick: saveDocumentNote }, '保存修改意见'),
          h('button', { type: 'button', 'data-md-action': 'cancel-docnote', onClick: function () { setDocNoteOpen(false); setDocNoteBody(''); } }, ctx.t('cancel'))));
    }

    function commentCard(annotation, mode) {
      const isDoc = annotationScope(annotation) === 'document';
      const isDraft = annotation.businessStatus === 'draft';
      const isHistory = mode === 'history';
      const isLast = mode === 'last';
      const locked = isDraft && !isLast && view.sendableDraftIds.indexOf(annotation.id) < 0;
      const sendable = isDraft && !isHistory && !isLast && !locked;
      const editing = editingId === annotation.id;
      const badgeText = isDoc ? '整篇修改意见' : (quoteNumber[annotation.id] ? ('#' + quoteNumber[annotation.id]) : '引文');
      const status = isLast ? '上次没发 · 旧版'
        : isHistory ? (annotation.businessStatus === 'resolved' ? '已处理' : '已发 · 旧版')
          : isDraft ? (locked ? '草稿 · 已锁定' : '草稿') : '已发';
      const actions = [];
      if (!editing) {
        if (isLast) {
          actions.push(h('button', { key: 'reselect', type: 'button', 'data-md-action': 'reselect-stale', onClick: function (event) { event.stopPropagation(); reselectItem(annotation.body); } }, '重选'));
          actions.push(h('button', { key: 'copy', type: 'button', 'data-md-action': 'copy-as-document', disabled: busy, onClick: function (event) { event.stopPropagation(); void copyAsDocumentDraft(annotation.body); } }, '复制为整篇修改意见'));
          actions.push(h('button', { key: 'discard', type: 'button', 'data-md-action': 'discard-stale', disabled: busy, onClick: function (event) { event.stopPropagation(); void doDelete(annotation, null); } }, '放弃'));
        } else if (isDraft) {
          if (!locked) {
            actions.push(h('button', { key: 'edit', type: 'button', 'data-md-action': 'edit-annotation', onClick: function (event) { event.stopPropagation(); startEdit(annotation); } }, '编辑'));
            actions.push(h('button', { key: 'delete', type: 'button', 'data-md-action': 'delete-annotation', disabled: busy, onClick: function (event) { event.stopPropagation(); requestDelete(annotation); } }, '删除'));
          }
        } else if (annotation.businessStatus === 'submitted') {
          if (isHistory) actions.push(h('button', { key: 'again', type: 'button', 'data-md-action': 'again-annotation', disabled: busy, onClick: function (event) { event.stopPropagation(); requestAgain(annotation); } }, '再提一次'));
          actions.push(h('button', { key: 'resolve', type: 'button', 'data-md-action': 'resolve-annotation', disabled: busy, onClick: function (event) { event.stopPropagation(); void resolveOne(annotation); } }, '标为已处理'));
          if (!isHistory) actions.push(h('button', { key: 'delete', type: 'button', 'data-md-action': 'delete-annotation', disabled: busy, onClick: function (event) { event.stopPropagation(); requestDelete(annotation); } }, '移除'));
        } else if (annotation.businessStatus === 'resolved' && isHistory) {
          actions.push(h('button', { key: 'again', type: 'button', 'data-md-action': 'again-annotation', disabled: busy, onClick: function (event) { event.stopPropagation(); requestAgain(annotation); } }, '再提一次'));
        }
      }
      let bodyNode;
      if (editing) {
        bodyNode = h('div', { className: 'md-card-editing' },
          h('textarea', { className: 'md-input', 'data-md-edit-input': '', value: editBody, onChange: function (event) { setEditBody(event.target.value); } }),
          h('div', { className: 'md-card-actions' },
            h('button', { type: 'button', 'data-md-action': 'save-edit', disabled: busy, onClick: function (event) { event.stopPropagation(); saveEdit(annotation); } }, '保存修改'),
            h('button', { type: 'button', 'data-md-action': 'cancel-edit', onClick: function (event) { event.stopPropagation(); setEditingId(null); setEditBody(''); } }, ctx.t('cancel'))));
      } else {
        bodyNode = h('div', { className: 'md-card-body' }, annotation.body || '');
      }
      return h('div', {
        key: annotation.id, className: 'md-card', 'data-md-annotation-card': '', 'data-annotation-id': annotation.id, 'data-md-card-id': annotation.id,
        'data-annotation-scope': annotationScope(annotation), 'data-location-state': annotation.location && annotation.location.state || 'pending',
        'data-business-status': annotation.businessStatus || 'draft', 'data-md-card-mode': mode,
        'data-status-label': status, 'data-highlighted': hoverId === annotation.id ? '1' : '0',
        onMouseEnter: function () { setHoverId(annotation.id); },
        onMouseLeave: function () { setHoverId(function (prev) { return prev === annotation.id ? null : prev; }); },
        onClick: function () { if (!isHistory && !isLast) focusAnnotation(annotation.id); },
      },
        h('div', { className: 'md-card-meta' },
          sendable && !editing ? h('input', { type: 'checkbox', 'aria-label': '选择这条待发草稿', 'data-md-draft-check': annotation.id, checked: draftChecks[annotation.id] !== false, disabled: busy, onChange: function () { toggleDraftCheck(annotation.id); }, onClick: function (event) { event.stopPropagation(); } }) : null,
          h('span', { className: 'md-badge' }, badgeText),
          h('span', { className: 'md-badge' }, status)),
        isDoc ? h('div', { className: 'md-card-exact' }, '整篇修改意见（不关联原文）') : h('div', { className: 'md-card-exact' }, annotation.origin ? annotation.origin.exact : ''),
        bodyNode,
        editing ? null : h('div', { className: 'md-card-actions' }, actions));
    }

    function highlightCard(highlight, historical) {
      const checked = !!highlightChecks[highlight.id];
      return h('div', {
        key: highlight.id, className: 'md-card', 'data-highlight-card': '', 'data-highlight-id': highlight.id, 'data-md-card-id': highlight.id,
        'data-kind': 'highlight', 'data-historical': historical ? '1' : '0', 'data-location-state': highlight.location && highlight.location.state || 'pending',
        'data-highlighted': hoverId === highlight.id ? '1' : '0',
        onMouseEnter: function () { setHoverId(highlight.id); },
        onMouseLeave: function () { setHoverId(function (prev) { return prev === highlight.id ? null : prev; }); },
        onClick: function () { setHoverId(highlight.id); if (!historical) focusAnnotation(highlight.id); },
      },
        h('div', { className: 'md-card-meta' },
          historical ? null : h('input', { type: 'checkbox', 'aria-label': '选择这条重点去整理', 'data-md-highlight-check': highlight.id, checked: checked, disabled: busy, onChange: function () { toggleHighlightCheck(highlight.id); }, onClick: function (event) { event.stopPropagation(); } }),
          h('span', { className: 'md-badge' }, historical ? '旧版重点' : '重点'),
          h('span', { className: 'md-card-body' }, historical ? '上一版，仅查看' : '不会随修改意见发送')),
        h('div', { className: 'md-card-exact' }, highlight.origin ? highlight.origin.exact : ''),
        historical ? null : h('div', { className: 'md-card-actions' },
          h('button', { type: 'button', 'data-md-action': 'cancel-highlight', disabled: busy, onClick: function (event) { event.stopPropagation(); void cancelHighlight(highlight); } }, '取消标注')));
    }

    function carryCard(item) {
      return h('div', { key: item.id, className: 'md-card', 'data-md-carry-card': item.id, 'data-md-card-mode': 'last' },
        h('div', { className: 'md-card-meta' }, h('span', { className: 'md-badge' }, '上次没发'), h('span', { className: 'md-badge' }, item.label || '未提交输入')),
        item.excerpt ? h('div', { className: 'md-card-exact' }, item.excerpt) : null,
        h('div', { className: 'md-card-body' }, item.body),
        h('div', { className: 'md-card-actions' },
          h('button', { type: 'button', 'data-md-action': 'carry-reselect', onClick: function () { reselectItem(item.body); } }, '重选'),
          h('button', { type: 'button', 'data-md-action': 'carry-copy-document', disabled: busy, onClick: function () { void copyAsDocumentDraft(item.body); } }, '复制为整篇修改意见'),
          h('button', { type: 'button', 'data-md-action': 'carry-discard', disabled: busy, onClick: function () { discardCarryover(item); } }, '放弃')));
    }

    const currentList = view.currentDrafts.concat(view.currentSent).sort(function (a, b) {
      return ((a.origin && a.origin.start) || -1) - ((b.origin && b.origin.start) || -1);
    }).map(function (annotation) { return commentCard(annotation, 'current'); });
    const lastList = view.lastUnsentDrafts.map(function (annotation) { return commentCard(annotation, 'last'); })
      .concat(view.carryoverInputs.map(carryCard));
    const historyList = view.historySent.concat(view.historyResolved).sort(function (a, b) {
      return ((a.origin && a.origin.start) || -1) - ((b.origin && b.origin.start) || -1);
    }).map(function (annotation) { return commentCard(annotation, 'history'); })
      .concat(view.historyHighlights.map(function (highlight) { return highlightCard(highlight, true); }));
    const tabs = h('div', { 'data-md-view-tabs': '', style: { display: 'flex', gap: '4px' } },
      h('button', { type: 'button', className: 'md-btn' + (activeView === 'current' ? ' md-primary' : ''), 'data-md-action': 'view-current', 'aria-pressed': activeView === 'current' ? 'true' : 'false', onClick: function () { setViewTab('current'); } }, '当前 ' + view.counts.current),
      view.counts.history > 0 ? h('button', { type: 'button', className: 'md-btn' + (activeView === 'history' ? ' md-primary' : ''), 'data-md-action': 'view-history', 'aria-pressed': activeView === 'history' ? 'true' : 'false', onClick: function () { setViewTab('history'); } }, '历史 ' + view.counts.history) : null);
    const side = h('aside', { className: 'md-side', 'data-md-side': '' },
      h('div', { className: 'md-side-title', style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
        h('span', null, ctx.t('review')),
        tabs),
      h('div', { style: { display: 'flex', gap: '4px', flexWrap: 'wrap', marginBottom: '8px' } },
        h('button', { type: 'button', className: 'md-btn', 'data-md-action': 'add-from-selection', onMouseDown: function (event) { event.preventDefault(); }, onClick: openContextFromExplicitSelection }, '提修改（当前选区）'),
        h('button', { type: 'button', className: 'md-btn', 'data-md-action': 'add-document-note', onClick: function () { setDocNoteOpen(!docNoteOpen); setDocNoteBody(''); } }, '+ 整篇修改意见')),
      h('div', { className: 'md-highlight-note', style: { marginBottom: '8px' } }, '选中正文后右键（或 ⌘/Ctrl+Shift+M / 侧栏「提修改（当前选区）」）：加入对话 / 记重点 / 提修改 / 复制。选中不再自动弹框。'),
      activeView === 'current' ? docNoteForm : null,
      activeView === 'current' ? [
        lastList.length ? h('div', { key: 'last-title', className: 'md-side-group' }, '上次没发（' + lastList.length + '）') : null,
        lastList,
        h('div', { key: 'current-title', className: 'md-side-group' }, '修改意见（' + (view.currentDrafts.length + view.currentSent.length) + '）'),
        currentList.length ? currentList : h('div', { key: 'current-empty', className: 'md-badge' }, '本版没有修改意见。右键所选正文点「提修改」。'),
        h('div', { key: 'hl-title', className: 'md-side-group' }, '我的重点（' + view.currentHighlights.length + '，不会随修改意见发送）'),
        view.currentHighlights.length ? h('div', { key: 'hl-action', style: { marginBottom: '6px' } },
          h('button', { type: 'button', className: 'md-btn', 'data-md-action': 'join-highlights', disabled: !checkedHighlights.length || busy, onClick: openHighlightPreview }, '加入对话整理（' + checkedHighlights.length + '）')) : null,
        view.currentHighlights.length ? view.currentHighlights.map(function (highlight) { return highlightCard(highlight, false); }) : h('div', { key: 'hl-empty', className: 'md-highlight-note' }, '还没有重点。选中正文右键「记重点」，不会随修改意见发送。'),
      ] : [
        historyList.length ? h('div', { key: 'history-title', className: 'md-side-group' }, '历史（' + view.counts.history + '）') : h('div', { key: 'history-empty', className: 'md-highlight-note' }, '还没有历史。'),
        historyList,
      ]);

    return side;
}


/** Selection bubble for a new anchored modification comment (no highlight promotion path). */
export function renderSelectionBubble(h, ctx) {
  const { selection, selectionNote, setSelectionNote, setSelection, clearBrowserSelection, saveSelectionAnnotation, busy, t } = ctx;
  if (!selection) return null;
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 900;
  const left = Math.max(8, Math.min(selection.rect.left, viewportWidth - 340));
  const top = Math.max(8, Math.min(selection.rect.bottom + 8, viewportHeight - 190));
  return h('div', { className: 'md-bubble', 'data-md-selection-bubble': '', 'data-md-selection-mode': 'annotation', style: { left: left + 'px', top: top + 'px' } },
    h('div', { style: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary,#59636e)', marginBottom: '4px' } }, '引用：' + selection.exact.slice(0, 80)),
    h('textarea', { className: 'md-input', 'data-md-selection-note': '', value: selectionNote, placeholder: '写入修改意见…', onChange: function (event) { setSelectionNote(event.target.value); } }),
    h('div', { className: 'md-bubble-row' },
      h('button', { type: 'button', className: 'md-btn', 'data-md-action': 'cancel-selection', onClick: function () { setSelection(null); setSelectionNote(''); clearBrowserSelection(); } }, t('cancel')),
      h('button', { type: 'button', className: 'md-btn md-primary', 'data-md-action': 'save-selection', disabled: busy, onClick: saveSelectionAnnotation }, t('save'))));
}

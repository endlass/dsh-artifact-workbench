import { selectionGuard } from './send-flow.js';

/** Phase 1B confirmation dialogs: send preview, sign-off blockers, retry, highlight preview, manual copy. */
export function renderConfirm(h, ctx) {
  const { confirmState, view, busy, checkedDrafts, draftChecks, generalNote, setGeneralNote, toggleDraftCheck,
    doSubmitDrafts, doApprove, doAgain, joinHighlightsConfirm, copyInsertFallback, setConfirmState, doDelete, t } = ctx;
    let confirmNode = null;
    if (confirmState) {
      const actions = [];
      let extra = [];
      const cancel = h('button', { key: 'cancel', type: 'button', className: 'md-btn', 'data-md-action': 'cancel-confirm', onClick: function () { setConfirmState(null); } }, t('cancel'));
      if (confirmState.kind === 'send') {
        const preview = view.currentDrafts.filter(function (a) { return view.sendableDraftIds.indexOf(a.id) >= 0; });
        extra = [
          h('p', { key: 'help' }, '将向当前会话发送已勾选的修改意见。发出后才会启动真实 Agent；取消勾选可拆批。'),
          h('div', { key: 'list', 'data-md-send-preview': '' }, preview.map(function (a) {
            return h('label', { key: a.id, style: { display: 'block', margin: '4px 0', whiteSpace: 'pre-wrap' } },
              h('input', { type: 'checkbox', 'data-md-preview-check': a.id, checked: draftChecks[a.id] !== false, disabled: busy, onChange: function () { toggleDraftCheck(a.id); } }),
              ' ' + (a.scope === 'document' ? '整篇修改意见' : '引文') + '：' + String(a.body || '').slice(0, 120));
          })),
          h('label', { key: 'nl', style: { display: 'block', marginTop: '8px' } }, '本轮说明（可选）'),
          h('textarea', { key: 'note', className: 'md-input', 'data-md-note-input': '', 'data-md-general-note': '', value: generalNote, placeholder: '补充给当前会话的本轮说明', maxLength: 4000, onChange: function (event) { setGeneralNote(event.target.value); } }),
          h('p', { key: 'limit' }, '已选 ' + checkedDrafts.length + ' 条 · 单批上限 50 条 / 32 KiB / 24,000 码点；超出请逐条取消勾选后分批发送。'),
        ];
        const guard = selectionGuard(checkedDrafts);
        if (guard) extra.push(h('p', { key: 'guard', style: { color: 'var(--dsw-alias-state-error-primary,#c00)' } }, guard));
        actions.push(cancel);
        actions.push(h('button', { key: 'ok', type: 'button', className: 'md-btn md-primary', 'data-md-action': 'confirm-send', disabled: busy || !!guard, onClick: function () { void doSubmitDrafts(confirmState); } }, '确认发给 Agent'));
      } else if (confirmState.kind === 'approve-blocked') {
        extra = [h('p', { key: 'msg' }, confirmState.message || ''), h('ul', { key: 'lines' }, (confirmState.lines || []).map(function (line, i) { return h('li', { key: i }, line); }))];
        if (confirmState.hiddenDetails && confirmState.hiddenDetails.length) extra.push(h('div', { key: 'hidden', 'data-md-hidden-blockers': '' }, '隐藏但仍阻断签收的项：', confirmState.hiddenDetails.map(function (line, i) { return h('div', { key: i }, line); })));
        actions.push(h('button', { key: 'close', type: 'button', className: 'md-btn', 'data-md-action': 'cancel-confirm', onClick: function () { setConfirmState(null); } }, '知道了'));
      } else if (confirmState.kind === 'approve' || confirmState.kind === 'approve-open') {
        extra = [h('p', { key: 'msg' }, confirmState.message || '')];
        actions.push(cancel);
        actions.push(h('button', { key: 'ok', type: 'button', className: 'md-btn md-primary', 'data-md-action': 'confirm-approve', onClick: function () { void doApprove(confirmState.acknowledge === true || confirmState.kind === 'approve-open'); } }, '确认签收（本地）'));
      } else if (confirmState.kind === 'again') {
        extra = [h('p', { key: 'msg' }, confirmState.message || ''), h('div', { key: 'exact', className: 'md-card-exact' }, confirmState.annotation.origin ? confirmState.annotation.origin.exact : '整篇修改意见'), h('div', { key: 'old', className: 'md-card-body' }, confirmState.annotation.body || '')];
        actions.push(cancel);
        actions.push(h('button', { key: 'ok', type: 'button', className: 'md-btn md-primary', 'data-md-action': 'confirm-again', onClick: function () { void doAgain(confirmState); } }, '新建当前版草稿'));
      } else if (confirmState.kind === 'highlight-preview') {
        const picked = new Set(confirmState.ids || []);
        const list = view.currentHighlights.filter(function (x) { return picked.has(x.id); });
        extra = [h('p', { key: 'msg' }, '将把所选重点的原文和文件名带入当前会话整理，不会修改或删除重点。'), h('div', { key: 'list', 'data-md-highlight-preview': '' }, list.map(function (x) { return h('div', { key: x.id, className: 'md-card-exact' }, x.origin ? x.origin.exact : ''); }))];
        actions.push(cancel);
        actions.push(h('button', { key: 'ok', type: 'button', className: 'md-btn md-primary', 'data-md-action': 'confirm-highlights', onClick: function () { joinHighlightsConfirm(confirmState); } }, '加入对话'));
      } else if (confirmState.kind === 'insert-fallback') {
        extra = [h('p', { key: 'msg' }, confirmState.message || ''), h('pre', { key: 'text', 'data-md-insert-fallback': '', style: { whiteSpace: 'pre-wrap', maxHeight: '200px', overflow: 'auto' } }, confirmState.text || '')];
        actions.push(h('button', { key: 'close', type: 'button', className: 'md-btn', 'data-md-action': 'cancel-confirm', onClick: function () { setConfirmState(null); } }, '关闭'));
        actions.push(h('button', { key: 'copy', type: 'button', className: 'md-btn md-primary', 'data-md-action': 'copy-fallback', onClick: function () { void copyInsertFallback(); } }, '复制引文'));
      } else if (confirmState.kind === 'delete') {
        extra = [h('p', { key: 'msg' }, confirmState.message || '')];
        actions.push(cancel);
        if (confirmState.annotation && confirmState.annotation.businessStatus === 'submitted') {
          actions.push(h('button', { key: 'hide', type: 'button', className: 'md-btn', 'data-md-action': 'confirm-delete-hide', onClick: function () { void doDelete(confirmState.annotation, null); } }, '仅隐藏（仍阻断签收）'));
          actions.push(h('button', { key: 'dismiss', type: 'button', className: 'md-btn md-primary', 'data-md-action': 'confirm-delete-dismiss', onClick: function () { void doDelete(confirmState.annotation, 'dismissed'); } }, '放弃并移除'));
        }
      } else {
        extra = [h('p', { key: 'msg' }, confirmState.message || '')];
        actions.push(cancel);
      }
      confirmNode = h('div', { className: 'md-confirm', 'data-md-confirm': confirmState.kind, role: 'dialog', 'aria-modal': 'true' },
        h('h4', null, confirmState.title || '确认'), extra, h('div', { className: 'md-confirm-actions' }, actions));
    }

  return confirmNode;
}

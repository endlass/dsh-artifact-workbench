/**
 * Shared Chinese feedback brief and its thin React preview. The brief accepts
 * only file label, readable location/excerpt and the requested change; it
 * never accepts highlights, audit fields, hidden items or raw file paths.
 */
export function escapeFeedback(value) {
  return JSON.stringify(String(value === undefined || value === null ? '' : value))
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export function selectedTargets(targets, selectedIds) {
  const picked = new Set(Array.isArray(selectedIds) ? selectedIds : []);
  return (Array.isArray(targets) ? targets : []).filter((target) => target && picked.has(target.id)
    && target.selectable !== false && target.hidden !== true && target.visibility !== 'hidden');
}

export function buildFeedbackBrief({ fileLabel, targets, selectedIds }) {
  const chosen = selectedTargets(targets, selectedIds);
  const file = String(fileLabel || '').replace(/\\/g, '/').split('/').pop();
  const lines = ['以下是我对这份文件的阅读反馈，请只处理下面列出的事项。', '', '文件：' + escapeFeedback(file)];
  chosen.forEach((target, index) => {
    lines.push('', (index + 1) + '. 位置与摘录', '位置：' + escapeFeedback(target.locationLabel),
      '摘录：' + escapeFeedback(target.excerpt), '希望怎么改：' + escapeFeedback(target.body));
  });
  return lines.join('\n').trimEnd();
}

/** Pure tree renderer used by the legacy Workbench; requires no hooks or CSS. */
export function renderFeedbackPreview(h, ctx) {
  const targets = (Array.isArray(ctx.targets) ? ctx.targets : []).filter((target) => target && target.selectable !== false && target.hidden !== true && target.visibility !== 'hidden');
  const chosen = selectedTargets(targets, ctx.selected || []);
  const text = buildFeedbackBrief({ fileLabel: ctx.fileLabel, targets, selectedIds: ctx.selected || [] });
  const row = (target, index) => h('label', { key: target.id, style: { display: 'block', margin: '6px 0', whiteSpace: 'pre-wrap' } },
    h('input', { type: 'checkbox', 'data-feedback-check': target.id, checked: (ctx.selected || []).indexOf(target.id) >= 0, disabled: ctx.busy, onChange: function () { ctx.onToggle(target.id); } }),
    ' ' + (index + 1) + '. ' + target.locationLabel + ' — ' + String(target.excerpt || '').slice(0, 120),
    h('div', { style: { marginLeft: '20px', opacity: 0.8 } }, String(target.body || '').slice(0, 120)));
  const count = chosen.length;
  return h('div', { className: 'wb-modalMask', 'data-feedback-preview': '' },
    h('div', { className: 'wb-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '放入对话前预览', style: { width: 'min(620px, 100%)' } },
      h('div', { className: 'wb-modalTitle' }, '放入对话前预览'),
      h('div', { className: 'wb-modalText' }, '文件：' + ctx.fileLabel + '；只列出原生锚点已核验的候选。已有未关闭意见默认不勾选。'),
      h('div', { style: { maxHeight: '24vh', overflow: 'auto' } }, targets.length ? targets.map(row) : h('div', { className: 'wb-modalText' }, '没有通过校验的 PPTX 候选意见。请重新选择页面/形状。')),
      ctx.skipped && ctx.skipped.length ? h('div', { className: 'wb-modalText' }, '另有 ' + ctx.skipped.length + ' 条来源不明或锚点未通过校验，需重新定位。') : null,
      h('pre', { className: 'wb-modalText', 'data-feedback-brief': '', style: { maxHeight: '30vh', overflow: 'auto', whiteSpace: 'pre-wrap' } }, count ? text : '请勾选要放入对话的修改意见。'),
      ctx.status ? h('div', { className: 'wb-modalText', 'data-feedback-status': ctx.status, role: 'status' }, ctx.status) : null,
      h('div', { className: 'wb-modalActions' },
        h('button', { type: 'button', className: 'wb-btn', disabled: ctx.busy, onClick: ctx.onClose }, '关闭'),
        h('button', { type: 'button', className: 'wb-linkBtn', 'data-feedback-action': 'copy', disabled: !count || ctx.busy, onClick: ctx.onCopy }, '复制简报'),
        h('button', { type: 'button', className: 'wb-btn wb-primary', 'data-feedback-action': 'insert', disabled: !count || ctx.busy, onClick: ctx.onConfirm }, '放入对话'))));
}

/**
 * Phase 1B: Markdown selection-action menu descriptors and conversation
 * payload builders. This module never reads host DOM, never sends a prompt and
 * never includes a path beyond the bare display filename.
 */
export const CONVERSATION_TEMPLATES = Object.freeze([
  { id: 'plain', label: '加入对话' },
  { id: 'explain', label: '通俗解释' },
  { id: 'translate', label: '翻成中文' },
]);

export const MENU_ITEMS = Object.freeze([
  { action: 'ctx-join', label: '加入对话', template: 'plain', secondary: false },
  { action: 'ctx-explain', label: '通俗解释', template: 'explain', secondary: true },
  { action: 'ctx-translate', label: '翻成中文', template: 'translate', secondary: true },
  { action: 'ctx-highlight', label: '记重点', secondary: false },
  { action: 'ctx-annotate', label: '提修改', shortcut: '⌘/Ctrl+Shift+M', secondary: false },
  { action: 'ctx-copy', label: '复制', secondary: false },
]);

export function bareName(fileName) {
  const bits = String(fileName || '').replace(/\\/g, '/').split('/').filter(Boolean);
  return bits.length ? bits[bits.length - 1] : 'Markdown 文档';
}

export function conversationPrompt(exact, fileName, template = 'plain') {
  const quote = String(exact == null ? '' : exact);
  const name = bareName(fileName);
  if (template === 'explain') {
    return '请用实施顾问能听懂的话解释下面这段来自《' + name + '》的原文，并举一个例子。只回答问题，不修改文件。\n\n' + quote;
  }
  if (template === 'translate') {
    return '请把下面这段来自《' + name + '》的原文翻成中文。只回答问题，不修改文件。\n\n' + quote;
  }
  return '来自《' + name + '》的原文摘录：\n\n' + quote;
}

export function conversationSummary(fileName, template = 'plain', exact = '') {
  const label = template === 'explain' ? '通俗解释' : template === 'translate' ? '翻成中文' : '原文摘录';
  const name = bareName(fileName);
  return { label: label + ' · ' + name, title: name, detail: '所选原文', body: String(exact || label) };
}

export function highlightDigest(highlights, fileName) {
  const list = Array.isArray(highlights) ? highlights : [];
  const name = bareName(fileName);
  const lines = ['请帮我整理下面来自《' + name + '》的重点，只回答问题，不修改文件。', ''];
  list.forEach((item, index) => {
    lines.push((index + 1) + '. ' + String(item && item.origin ? item.origin.exact : ''));
  });
  return lines.join('\n');
}

export function menuDisabledReasons(canAnchor, writable) {
  return { join: !canAnchor, highlight: !canAnchor || !writable, annotate: !canAnchor || !writable, copy: false };
}


/** Render the selection menu from MENU_ITEMS; menu handlers own all actions. */
export function renderContextMenu(h, menu, busy, handlers, viewportWidth, viewportHeight) {
  const vw = viewportWidth || 1200;
  const vh = viewportHeight || 900;
  const anchorReady = !!menu.canAnchor;
  const run = {
    'ctx-join': function () { handlers.join('plain'); },
    'ctx-explain': function () { handlers.join('explain'); },
    'ctx-translate': function () { handlers.join('translate'); },
    'ctx-highlight': handlers.highlight,
    'ctx-annotate': handlers.annotate,
    'ctx-copy': handlers.copy,
  };
  return h('div', { className: 'md-ctx-menu', 'data-md-context-menu': '', role: 'menu', style: { left: Math.max(8, Math.min(menu.x, vw - 214)) + 'px', top: Math.max(8, Math.min(menu.y, vh - 260)) + 'px' } },
    MENU_ITEMS.map(function (item) {
      const needsAnchor = item.action !== 'ctx-copy';
      const needsWrite = item.action === 'ctx-highlight' || item.action === 'ctx-annotate';
      const disabled = busy || (needsAnchor && !anchorReady) || (needsWrite && !menu.writable);
      return h('button', {
        key: item.action, type: 'button', role: 'menuitem', 'data-md-action': item.action, disabled,
        style: item.secondary ? { paddingLeft: '22px', fontSize: '12px' } : undefined,
        title: disabled && needsAnchor && menu.anchorError ? ('当前选区无法建立锚点：' + menu.anchorError) : '',
        onClick: run[item.action],
      }, item.label + (item.shortcut ? '　' + item.shortcut : ''));
    }));
}

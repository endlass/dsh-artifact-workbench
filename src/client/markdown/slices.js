/**
 * Wave B A6 unified single-pass slicer (pure React-free, DOM-free).
 * One pass computes code-point cut points from inline runs / lexical tokens /
 * every covering annotation ID / tail-badge positions. Each code point is
 * emitted exactly once; all covering comment IDs and highlight IDs are kept.
 */
import { tokenizeCode } from './code-highlight.js';

function cpChars(text) { return Array.from(String(text ?? '')); }
function cpLen(text) { return cpChars(text).length; }

function runCuts(block, marks, commentNumbers, lastEndByComment) {
  const chars = cpChars(block.text);
  const blockStart = block.tStart;
  const blockEnd = blockStart + chars.length;
  let baseRuns;
  if (block.blockType === 'code_block') {
    const tokens = tokenizeCode(block.code && block.code.language, block.text);
    let pos = blockStart;
    baseRuns = tokens.map((t) => {
      const len = cpLen(t.text);
      const run = { start: pos, end: pos + len, tokenType: t.type };
      pos += len;
      return run;
    });
    if (pos !== blockEnd) baseRuns = [{ start: blockStart, end: blockEnd, tokenType: 'plain' }];
  } else {
    const runs = Array.isArray(block.inlineRuns) && block.inlineRuns.length ? block.inlineRuns : [{ text: block.text, marks: [] }];
    let pos = blockStart;
    baseRuns = runs.map((r) => {
      const len = cpLen(r.text);
      const run = {
        start: pos, end: pos + len,
        code: !!r.code, href: r.href || null,
        strong: (r.marks || []).includes('strong'),
        em: (r.marks || []).includes('em'),
        del: (r.marks || []).includes('s') || (r.marks || []).includes('del'),
      };
      pos += len;
      return run;
    });
    if (pos !== blockEnd) baseRuns = [{ start: blockStart, end: blockEnd }];
  }
  const cutSet = new Set();
  for (const r of baseRuns) { cutSet.add(r.start); cutSet.add(r.end); }
  for (const m of marks) {
    if (!m || typeof m.start !== 'number' || typeof m.end !== 'number') continue;
    if (m.end <= blockStart || m.start >= blockEnd) continue;
    cutSet.add(Math.max(blockStart, m.start));
    cutSet.add(Math.min(blockEnd, m.end));
  }
  return { chars, blockStart, blockEnd, baseRuns, cuts: Array.from(cutSet).sort((a, b) => a - b) };
}

/**
 * @param {object[]} blocks projection.blocks
 * @param {{id:string,kind?:string,start:number,end:number}[]} marks flat marks (global T)
 * @param {{commentNumbers?:Record<string,number>}} [options]
 */
export function sliceBlocks(blocks, marks, options = {}) {
  const commentNumbers = options.commentNumbers || {};
  const validMarks = (marks || []).filter((m) => m && typeof m.start === 'number' && typeof m.end === 'number' && m.end > m.start);
  const lastEndByComment = new Map();
  for (const m of validMarks) {
    if ((m.kind || 'comment') !== 'comment') continue;
    const prev = lastEndByComment.get(m.id) || -1;
    if (m.end > prev) lastEndByComment.set(m.id, m.end);
  }
  const slices = [];
  for (const block of blocks) {
    const { chars, blockStart, blockEnd, baseRuns, cuts } = runCuts(block, validMarks, commentNumbers, lastEndByComment);
    const localMarks = validMarks.filter((m) => (m.kind || 'comment') !== 'highlight' || true)
      .filter((m) => m.end > blockStart && m.start < blockEnd);
    const segments = [];
    let runIndex = 0;
    for (let i = 0; i + 1 < cuts.length; i += 1) {
      const a = cuts[i]; const b = cuts[i + 1];
      if (b <= a) continue;
      while (runIndex < baseRuns.length && baseRuns[runIndex].end <= a) runIndex += 1;
      const run = baseRuns[runIndex] || baseRuns[baseRuns.length - 1] || { start: blockStart, end: blockEnd };
      const relStart = a - blockStart;
      const text = chars.slice(relStart, relStart + (b - a)).join('');
      const commentIds = []; const highlightIds = [];
      for (const m of localMarks) {
        if (m.start < b && m.end > a) {
          if ((m.kind || 'comment') === 'highlight') { if (!highlightIds.includes(m.id)) highlightIds.push(m.id); }
          else if (!commentIds.includes(m.id)) commentIds.push(m.id);
        }
      }
      const tailIds = commentIds.filter((id) => lastEndByComment.get(id) === b && text.length > 0)
        .sort((x, y) => (commentNumbers[x] ?? 1e9) - (commentNumbers[y] ?? 1e9));
      const tailVisible = tailIds.length > 3 ? tailIds.slice(0, 3) : tailIds;
      const tailOverflow = Math.max(0, tailIds.length - 3);
      const seg = {
        start: a, end: b, text,
        commentIds, highlightIds,
        tailBadges: tailVisible.map((id) => ({ id, number: commentNumbers[id] ?? null })),
        tailOverflow,
        tailAllIds: tailIds,
        tailOverflowIds: tailIds.length > 3 ? tailIds.slice(3) : [],
        style: {
          code: !!run.code, href: run.href || null,
          strong: !!run.strong, em: !!run.em, del: !!run.del,
          tokenType: run.tokenType || null,
        },
      };
      segments.push(seg);
    }
    if (segments.length === 0 && block.text === '') segments.push({
      start: blockStart, end: blockStart, text: '', commentIds: [], highlightIds: [], tailBadges: [], tailOverflow: 0,
      style: { code: false, href: null, strong: false, em: false, del: false, tokenType: null },
    });
    slices.push({
      blockId: block.blockId, blockType: block.blockType, blockStart, blockEnd,
      text: block.text, textFromSegments: segments.map((s) => s.text).join(''),
      segments,
      tailBadgeCount: segments.reduce((n, s) => n + s.tailBadges.length + (s.tailOverflow > 0 ? 1 : 0), 0),
    });
  }
  return slices;
}

/** ID → every slice fragment (used for bidirectional hover/click; never CSS selector interpolation). */
export function buildFragmentIndex(slices) {
  const index = {};
  for (const slice of slices || []) {
    for (let si = 0; si < slice.segments.length; si += 1) {
      const s = slice.segments[si];
      for (const id of s.commentIds) {
        (index[id] || (index[id] = { kind: 'comment', fragments: [] })).fragments.push({ blockId: slice.blockId, segmentIndex: si, start: s.start, end: s.end });
      }
      for (const id of s.highlightIds) {
        (index[id] || (index[id] = { kind: 'highlight', fragments: [] })).fragments.push({ blockId: slice.blockId, segmentIndex: si, start: s.start, end: s.end });
      }
    }
  }
  return index;
}

export default sliceBlocks;

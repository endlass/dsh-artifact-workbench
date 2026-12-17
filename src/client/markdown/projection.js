/**
 * md-text-quote@1 — locked Markdown text projection for gate 1a-2.
 *
 * Host and client compute/read the same deterministic projection:
 *   raw bytes -> revisionSha256 -> strict UTF-8 -> view (BOM stripped, LF)
 *   -> markdown-it@15.1.0 (html:false, linkify:false, typographer:false,
 *      breaks:false, maxNesting:32, zero third-party plugins)
 *   -> logical leaf blocks -> T (Unicode code points) + boundaries[] + objects[]
 *   -> projectionSha256.
 *
 * Only the contract's five leaf types enter T: heading, paragraph,
 * list_item_paragraph, table_cell, code_block.  Structural separators are
 * recorded in boundaries[] with kind block|row|cell; objects (image, Mermaid
 * fence, unsupported embed) are opaque gaps and add no T characters.
 */
import MarkdownIt from 'markdown-it';

export const PROJECTION_VERSION = 'md-T-v1';
export const MARKDOWN_IT_VERSION = '15.1.0';
export const MAX_ORIGINAL_BYTES = 5 * 1024 * 1024;
export const LIMITS = Object.freeze({
  maxOriginalBytes: MAX_ORIGINAL_BYTES,
  maxBlocks: 20000,
  maxTokens: 150000,
  maxNesting: 32,
  maxExactCodePoints: 2000,
  maxExactTotalCodePoints: 4000,
  maxSegments: 16,
  maxPrefixSuffixCodePoints: 48,
});

const PARSER_OPTIONS = Object.freeze({
  html: false,
  linkify: false,
  typographer: false,
  breaks: false,
  maxNesting: 32,
  xhtmlOut: false,
  langPrefix: 'language-',
});
const PARSER_PROFILE = Object.freeze({
  name: 'markdown-it',
  version: MARKDOWN_IT_VERSION,
  preset: 'default',
  options: PARSER_OPTIONS,
  plugins: [],
});

export class TextQuoteError extends Error {
  constructor(code, message, details) {
    super(message || code);
    this.name = 'TextQuoteError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
  return '{' + keys.map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
}

export function codePointLength(text) {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    count += 1;
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i += 1;
    }
  }
  return count;
}

export function codePointSlice(text, start, end) {
  const points = Array.from(text);
  return points.slice(start, end).join('');
}

// A8: one linear index per projection (non-enumerable, not part of the hash).
// The same index is reused by every validateOrigin/createOrigin call and by
// the view's decoration/slicing helpers; a new projection gets a new index.
let projectionIndexBuildCount = 0;
const projectionIndexCache = new WeakMap();

export function getProjectionIndexBuildCount() { return projectionIndexBuildCount; }

function buildProjectionIndex(text) {
  projectionIndexBuildCount += 1;
  const cpCount = codePointLength(text);
  const cpToUtf16 = new Uint32Array(cpCount + 1);
  const utf16ToCp = new Uint32Array(text.length + 1);
  let cp = 0;
  let u16 = 0;
  while (u16 < text.length) {
    cpToUtf16[cp] = u16;
    utf16ToCp[u16] = cp;
    const c = text.codePointAt(u16);
    u16 += c > 0xffff ? 2 : 1;
    cp += 1;
  }
  cpToUtf16[cp] = u16;
  utf16ToCp[text.length] = cp;

  const graphemeStarts = new Set([0, cpCount]);
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    for (const part of segmenter.segment(text)) {
      graphemeStarts.add(utf16ToCp[part.index]);
    }
  } else {
    for (let i = 0; i < text.length; i += 1) {
      const unit = text.charCodeAt(i);
      if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < text.length) {
        const next = text.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) i += 1;
      }
      graphemeStarts.add(utf16ToCp[i + 1]);
    }
  }
  return { cpToUtf16, utf16ToCp, graphemeStarts, codePointLength: cpCount };
}

/** Reuse (or lazily create) the non-enumerable index for a projection. */
export function ensureProjectionIndex(projection) {
  if (projection && projection.index) return projection.index;
  let index = projectionIndexCache.get(projection);
  if (!index) {
    index = buildProjectionIndex(projection.T);
    projectionIndexCache.set(projection, index);
    try {
      Object.defineProperty(projection, 'index', { value: index, enumerable: false, configurable: true });
    } catch { /* frozen projection: WeakMap still caches it */ }
  }
  return index;
}

/** Project a code-point range without copying the whole T (uses the cached map). */
export function sliceProjection(projection, start, end) {
  const index = ensureProjectionIndex(projection);
  const a = Math.max(0, Math.min(Number.isInteger(start) ? start : 0, index.codePointLength));
  const b = Math.max(a, Math.min(Number.isInteger(end) ? end : 0, index.codePointLength));
  return projection.T.slice(index.cpToUtf16[a], index.cpToUtf16[b]);
}

/** UTF-16 index -> code point index (clamped). */
export function utf16ToCodePoint(text, utf16Index) {
  return codePointLength(text.slice(0, utf16Index));
}

/** Code point index -> UTF-16 index (clamped). */
export function codePointToUtf16(text, codePointIndex) {
  let seen = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (seen === codePointIndex) return i;
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i += 1;
    }
    seen += 1;
  }
  if (seen === codePointIndex) return text.length;
  return text.length;
}

async function sha256Hex(value) {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export { sha256Hex };

/**
 * Bidirectional mapping helpers: DOM text-node UTF-16 offset ↔ block-local
 * code point ↔ global T code point.  UI code builds its per-text-node entries
 * from these primitives (never Selection.toString()/innerText).
 */
export function blockLocalToGlobal(block, localCodePoint) {
  return block.tStart + localCodePoint;
}

export function globalToBlockPosition(projection, globalCodePoint) {
  for (const block of projection.blocks) {
    if (globalCodePoint >= block.tStart && globalCodePoint <= block.tEnd) {
      return { block, localCodePoint: globalCodePoint - block.tStart };
    }
  }
  return null;
}

export function blockUtf16ToGlobal(block, utf16Offset) {
  return block.tStart + utf16ToCodePoint(block.text, utf16Offset);
}

export function globalToBlockUtf16(projection, globalCodePoint) {
  const located = globalToBlockPosition(projection, globalCodePoint);
  if (!located) return null;
  return { block: located.block, utf16Offset: codePointToUtf16(located.block.text, located.localCodePoint) };
}

function linesOf(map) {
  if (!Array.isArray(map) || map.length < 2) return null;
  return { startLine: map[0] + 1, endLine: map[1] };
}

function inlineFlatten(inlineToken) {
  const parts = [];
  const objects = [];
  const runs = [];
  const marks = [];
  let length = 0;
  const appendRun = (text, code) => {
    if (!text) return;
    parts.push(text);
    length += codePointLength(text);
    const link = [...marks].reverse().find((mark) => mark.type === 'link');
    const run = { text, marks: marks.map((mark) => mark.type) };
    if (code) run.code = true;
    if (link && link.href) run.href = link.href;
    const previous = runs[runs.length - 1];
    if (previous && !code && !previous.code
      && previous.marks.join(',') === run.marks.join(',') && (previous.href || '') === (run.href || '')) {
      previous.text += text;
    } else {
      runs.push(run);
    }
  };
  if (inlineToken && inlineToken.type !== 'inline') {
    throw new TextQuoteError('projection-error', 'expected inline token');
  }
  for (const token of (inlineToken && inlineToken.children) || []) {
    switch (token.type) {
      case 'text':
      case 'text_special':
      case 'html_inline':
        appendRun(token.content || '', false);
        break;
      case 'code_inline':
        appendRun(token.content || '', true);
        break;
      case 'softbreak':
        appendRun(' ', false);
        break;
      case 'hardbreak':
        appendRun('\n', false);
        break;
      case 'image':
        objects.push({ at: length, objectKind: 'image', source: token.attrGet ? token.attrGet('src') : null });
        break;
      case 'em_open':
        marks.push({ type: 'em' });
        break;
      case 'strong_open':
        marks.push({ type: 'strong' });
        break;
      case 's_open':
        marks.push({ type: 's' });
        break;
      case 'link_open': {
        const href = token.attrGet ? token.attrGet('href') : null;
        marks.push({ type: 'link', href });
        break;
      }
      case 'em_close':
      case 'strong_close':
      case 's_close':
      case 'link_close':
        marks.pop();
        break;
      default:
        throw new TextQuoteError('projection-error', `unsupported inline token: ${token.type}`);
    }
  }
  return { text: parts.join(''), objects, runs };
}

function pushBlock(units, block, hint) {
  units.push({ unit: 'block', block, ...(hint ? { hint } : {}) });
}

export function listStart(token) {
  if (!token || typeof token.attrGet !== 'function') return 1;
  const value = token.attrGet('start');
  if (value === null || value === undefined || value === '') return 1;
  const number = Number(value);
  return Number.isInteger(number) ? number : 1;
}

function scanTokens(tokens) {
  const units = [];
  const listStack = [];
  let blockquoteDepth = 0;
  let tableIndex = 0;
  let i = 0;
  let maxNesting = 0;
  let depth = 0;
  for (const token of tokens) {
    if (token.nesting > 0) depth += 1;
    else if (token.nesting < 0) depth -= 1;
    if (depth > maxNesting) maxNesting = depth;
  }

  // Layout-only hints.  They are collected OUTSIDE the block objects and are
  // never part of digestSource / projectionSha256.
  function takeHint() {
    const hint = {};
    const list = listStack[listStack.length - 1];
    if (list && list.currentItem) {
      const item = list.currentItem;
      hint.list = {
        depth: listStack.length,
        ordered: list.ordered,
        index: item.index,
        continuation: item.hasBlock === true,
      };
      item.hasBlock = true;
    }
    if (blockquoteDepth > 0) hint.blockquoteDepth = blockquoteDepth;
    return Object.keys(hint).length > 0 ? hint : null;
  }

  while (i < tokens.length) {
    const token = tokens[i];
    switch (token.type) {
      case 'heading_open': {
        const inline = tokens[i + 1];
        const flat = inlineFlatten(inline);
        const level = Number(String(token.tag || 'h1').slice(1)) || 1;
        pushBlock(units, {
          blockType: 'heading', text: flat.text, sourceLines: linesOf(token.map),
          heading: { level }, objects: flat.objects, inlineRuns: flat.runs,
        }, takeHint());
        i += 3;
        break;
      }
      case 'paragraph_open': {
        const flat = inlineFlatten(tokens[i + 1]);
        const sourceLines = linesOf(token.map);
        const hint = takeHint();
        if (flat.text.length === 0) {
          // An image-only paragraph is an opaque gap, not an empty leaf block.
          if (flat.objects.length === 0) {
            i += 3;
            break;
          }
          for (const object of flat.objects) {
            units.push({ unit: 'opaque', objectKind: object.objectKind, source: object.source ?? null, sourceLines });
          }
        } else {
          pushBlock(units, {
            blockType: listStack.length > 0 ? 'list_item_paragraph' : 'paragraph',
            text: flat.text, sourceLines, objects: flat.objects, inlineRuns: flat.runs,
          }, hint);
        }
        i += 3;
        break;
      }
      case 'list_item_open': {
        const list = listStack[listStack.length - 1];
        if (list) {
          const index = list.next;
          list.next += 1;
          list.currentItem = { index, hasBlock: false };
        }
        i += 1;
        break;
      }
      case 'list_item_close': {
        const list = listStack[listStack.length - 1];
        if (list) list.currentItem = null;
        i += 1;
        break;
      }
      case 'bullet_list_open':
      case 'ordered_list_open': {
        const ordered = token.type === 'ordered_list_open';
        const start = ordered ? listStart(token) : 1;
        listStack.push({
          ordered, start, next: start, currentItem: null,
          markup: token.markup || (ordered ? '.' : '-'),
        });
        i += 1;
        break;
      }
      case 'bullet_list_close':
      case 'ordered_list_close': {
        listStack.pop();
        i += 1;
        break;
      }
      case 'blockquote_open':
        blockquoteDepth += 1;
        i += 1;
        break;
      case 'blockquote_close':
        blockquoteDepth = Math.max(0, blockquoteDepth - 1);
        i += 1;
        break;
      case 'hr':
        i += 1;
        break;
      case 'fence':
      case 'code_block': {
        const info = String(token.info || '').trim().split(/\s+/)[0].toLowerCase();
        const hint = takeHint();
        if (token.type === 'fence' && info === 'mermaid') {
          units.push({ unit: 'opaque', objectKind: 'mermaid_fence', content: token.content || '', sourceLines: linesOf(token.map) });
        } else {
          pushBlock(units, {
            blockType: 'code_block', text: token.content || '',
            sourceLines: linesOf(token.map), objects: [],
            code: { language: info || null, fenced: token.type === 'fence' },
          }, hint);
        }
        i += 1;
        break;
      }
      case 'table_open': {
        const tableHint = takeHint();
        let j = i + 1;
        let row = -1;
        let col = -1;
        let rowMap = token.map;
        while (j < tokens.length && tokens[j].type !== 'table_close') {
          const inner = tokens[j];
          if (inner.type === 'tr_open') {
            row += 1;
            col = -1;
            rowMap = inner.map || token.map;
          } else if (inner.type === 'th_open' || inner.type === 'td_open') {
            col += 1;
            let k = j + 1;
            let inline = null;
            while (k < tokens.length && tokens[k].type !== 'th_close' && tokens[k].type !== 'td_close') {
              if (tokens[k].type === 'inline') { inline = tokens[k]; break; }
              k += 1;
            }
            const flat = inlineFlatten(inline);
            pushBlock(units, {
              blockType: 'table_cell', text: flat.text, sourceLines: linesOf(rowMap),
              cell: { row, col }, tableIndex, objects: flat.objects, inlineRuns: flat.runs,
            }, tableHint ? { ...tableHint, ...(tableHint.list ? { list: { ...tableHint.list } } : {}) } : null);
          }
          j += 1;
        }
        tableIndex += 1;
        i = j + 1;
        break;
      }
      default:
        throw new TextQuoteError('projection-error', `unsupported block token: ${token.type}`);
    }
  }
  return { units, maxNesting };
}

/**
 * Project raw Markdown bytes.  Returns {ok:true, projection} or
 * {ok:false, code, message, fallbackText?}.  Size/structure over-budget cases
 * are reported explicitly (callers fall back to safe plain text).
 */
export async function projectMarkdown(rawBytes) {
  if (!(rawBytes instanceof Uint8Array)) {
    throw new TypeError('projectMarkdown expects a Uint8Array/Buffer');
  }
  if (rawBytes.byteLength > MAX_ORIGINAL_BYTES) {
    return { ok: false, code: 'too-large', message: 'file exceeds 5 MiB projection budget' };
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
  } catch {
    return { ok: false, code: 'invalid-utf8', message: 'file is not valid UTF-8' };
  }
  if (text.includes('\u0000')) {
    return { ok: false, code: 'nul-byte', message: 'file contains NUL' };
  }
  const revisionSha256 = await sha256Hex(rawBytes);
  let view = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  view = view.replace(/\r\n?/g, '\n');

  let tokens;
  try {
    const md = new MarkdownIt('default', PARSER_OPTIONS);
    tokens = md.parse(view, {});
  } catch (error) {
    return { ok: false, code: 'projection-error', message: String(error && error.message || error), fallbackText: view };
  }
  if (tokens.length > LIMITS.maxTokens) {
    return { ok: false, code: 'too-many-tokens', message: `token count ${tokens.length} exceeds ${LIMITS.maxTokens}`, fallbackText: view };
  }

  let scanned;
  try {
    scanned = scanTokens(tokens);
  } catch (error) {
    return { ok: false, code: error.code || 'projection-error', message: String(error.message || error), fallbackText: view };
  }
  if (scanned.maxNesting > LIMITS.maxNesting) {
    return { ok: false, code: 'too-deep', message: `nesting ${scanned.maxNesting} exceeds ${LIMITS.maxNesting}`, fallbackText: view };
  }
  const blockCount = scanned.units.filter((unit) => unit.unit === 'block').length;
  if (blockCount > LIMITS.maxBlocks) {
    return { ok: false, code: 'too-many-blocks', message: `leaf block count ${blockCount} exceeds ${LIMITS.maxBlocks}`, fallbackText: view };
  }

  const blocks = [];
  const boundaries = [{ at: 0, kind: 'start' }];
  const objects = [];
  const layoutHints = {};
  const headingCounts = new Map();
  let T = '';
  let at = 0;
  let lastLeaf = null;

  for (const unit of scanned.units) {
    if (unit.unit === 'opaque') {
      const id = `o${objects.length}`;
      objects.push({ id, objectKind: unit.objectKind, at, source: unit.source ?? null,
        ...(unit.content !== undefined ? { content: unit.content } : {}), sourceLines: unit.sourceLines || null });
      boundaries.push({ at, kind: 'opaque', blockId: id, objectKind: unit.objectKind });
      continue;
    }
    const block = unit.block;
    if (lastLeaf !== null) {
      let sep = '\n';
      let kind = 'block';
      if (lastLeaf.blockType === 'table_cell' && block.blockType === 'table_cell'
        && lastLeaf.tableIndex === block.tableIndex) {
        if (block.cell.row === lastLeaf.cell.row) { sep = '\t'; kind = 'cell'; }
        else kind = 'row';
      }
      boundaries.push({ at, kind });
      T += sep;
      at += 1;
    }
    block.blockIndex = blocks.length;
    block.blockId = `b${block.blockIndex}`;
    block.tStart = at;
    if (unit.hint) layoutHints[block.blockId] = unit.hint;
    block.tEnd = at + codePointLength(block.text);
    if (block.blockType === 'heading') {
      const key = `${block.heading.level}\u0000${block.text}`;
      const ordinal = (headingCounts.get(key) || 0) + 1;
      headingCounts.set(key, ordinal);
      block.heading.ordinal = ordinal;
    }
    for (const object of block.objects) {
      const id = `o${objects.length}`;
      objects.push({ id, objectKind: object.objectKind, at: block.tStart + object.at, blockId: block.blockId, source: object.source ?? null });
      boundaries.push({
        at: block.tStart + object.at, kind: 'opaque',
        blockId: block.blockId, objectKind: object.objectKind,
      });
    }
    delete block.objects;
    T += block.text;
    at = block.tEnd;
    blocks.push(block);
    lastLeaf = block;
  }
  boundaries.push({ at, kind: 'end' });

  const parserConfigSha256 = await sha256Hex(canonicalJson(PARSER_PROFILE));
  // layoutHints is deliberately OUTSIDE digestSource: pure presentation hints
  // cannot alter md-T-v1, T, blocks, boundaries or projectionSha256.
  const projection = {
    projectionVersion: PROJECTION_VERSION,
    parser: PARSER_PROFILE,
    parserConfigSha256,
    revisionSha256,
    T,
    blocks,
    boundaries,
    objects,
    layoutHints,
    tokenCount: tokens.length,
    maxNesting: scanned.maxNesting,
  };
  const digestSource = {
    projectionVersion: projection.projectionVersion,
    parserConfigSha256,
    revisionSha256,
    T: projection.T,
    blocks,
    boundaries,
    objects,
    tokenCount: projection.tokenCount,
    maxNesting: projection.maxNesting,
  };
  projection.projectionSha256 = await sha256Hex(canonicalJson(digestSource));
  ensureProjectionIndex(projection);
  return { ok: true, projection };
}

/** Grapheme cluster boundaries of T expressed as code-point offsets. */
export function graphemeBoundaries(text) {
  const set = new Set([0, codePointLength(text)]);
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    for (const part of segmenter.segment(text)) set.add(utf16ToCodePoint(text, part.index));
  } else {
    // Conservative fallback: do not allow splitting surrogate pairs.
    for (let i = 0; i < text.length; i += 1) {
      const unit = text.charCodeAt(i);
      if (unit >= 0xd800 && unit <= 0xdbff) i += 1;
      set.add(utf16ToCodePoint(text, i + 1));
    }
  }
  return set;
}

function structuralSeparatorPositions(projection, start, end) {
  const positions = [];
  for (const boundary of projection.boundaries) {
    if (!['block', 'row', 'cell'].includes(boundary.kind)) continue;
    if (boundary.at < start || boundary.at >= end) continue;
    positions.push(boundary.at);
  }
  positions.sort((a, b) => a - b);
  return positions;
}

function textWithoutStructuralSeparators(projection, start, end) {
  const structural = new Set(structuralSeparatorPositions(projection, start, end));
  const points = Array.from(sliceProjection(projection, start, end));
  let out = '';
  for (let i = 0; i < points.length; i += 1) {
    if (!structural.has(start + i)) out += points[i];
  }
  return out;
}

function visibleGraphemeCount(text) {
  if (!text) return 0;
  const trimmed = text.replace(/^\s+|\s+$/gu, '');
  if (trimmed.length === 0) return 0;
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    let count = 0;
    for (const part of segmenter.segment(trimmed)) {
      if (/\S/u.test(part.segment) && !/^[\u200B-\u200D\uFEFF]+$/u.test(part.segment)) count += 1;
    }
    return count;
  }
  return Array.from(trimmed).length;
}

/**
 * Build an immutable selection origin for [start,end) (code point offsets in T).
 * Throws TextQuoteError(code) for illegal selections.  A8: uses the shared
 * linear grapheme/code-point index, never re-scans the whole T per call.
 */
export async function createOrigin(projection, options) {
  const { start, end } = options;
  const index = ensureProjectionIndex(projection);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > index.codePointLength) {
    throw new TextQuoteError('invalid-selection', 'selection out of range');
  }
  for (const object of projection.objects || []) {
    if (start < object.at && object.at < end) {
      throw new TextQuoteError('invalid-selection', 'selection crosses an opaque object boundary');
    }
  }
  for (const boundary of projection.boundaries) {
    if (boundary.kind === 'opaque' && start < boundary.at && boundary.at < end) {
      throw new TextQuoteError('invalid-selection', 'selection crosses an opaque object boundary');
    }
  }
  const T = projection.T;
  const boundaries = index.graphemeStarts;
  if (!boundaries.has(start) || !boundaries.has(end)) {
    throw new TextQuoteError('invalid-selection', 'selection splits a grapheme cluster');
  }
  const exact = sliceProjection(projection, start, end);
  const visibleText = textWithoutStructuralSeparators(projection, start, end);
  if (visibleGraphemeCount(visibleText) < 2) {
    throw new TextQuoteError('invalid-selection', 'selection needs at least 2 visible grapheme clusters');
  }
  if (codePointLength(exact) > LIMITS.maxExactCodePoints) {
    throw new TextQuoteError('selection-too-long', `exact exceeds ${LIMITS.maxExactCodePoints} code points`);
  }

  const segments = [];
  for (const block of projection.blocks) {
    if (block.tEnd <= start || block.tStart >= end) continue;
    const segStart = Math.max(start, block.tStart);
    const segEnd = Math.min(end, block.tEnd);
    if (segEnd <= segStart) continue;
    const segment = {
      start: segStart,
      end: segEnd,
      exact: sliceProjection(projection, segStart, segEnd),
      blockId: block.blockId,
      blockIndex: block.blockIndex,
      blockType: block.blockType,
      localStart: segStart - block.tStart,
      localEnd: segEnd - block.tStart,
      blockSummary: codePointSlice(block.text, 0, LIMITS.maxPrefixSuffixCodePoints),
      sourceLines: block.sourceLines || null,
    };
    if (block.cell) segment.cell = block.cell;
    if (block.heading) segment.heading = block.heading;
    if (block.code) segment.code = block.code;
    segments.push(segment);
  }
  if (segments.length === 0) throw new TextQuoteError('invalid-selection', 'selection has no text segment');
  if (segments.length > LIMITS.maxSegments) {
    throw new TextQuoteError('selection-too-long', `segments exceed ${LIMITS.maxSegments}`);
  }
  if (textWithoutStructuralSeparators(projection, start, end) !== segments.map((s) => s.exact).join('')) {
    throw new TextQuoteError('invalid-selection', 'segments do not cover the selected text exactly');
  }

  const prefixStart = (() => {
    let candidate = Math.max(0, start - LIMITS.maxPrefixSuffixCodePoints);
    while (candidate < start && !boundaries.has(candidate)) candidate += 1;
    return candidate;
  })();
  const suffixEnd = (() => {
    let candidate = Math.min(index.codePointLength, end + LIMITS.maxPrefixSuffixCodePoints);
    while (candidate > end && !boundaries.has(candidate)) candidate -= 1;
    return candidate;
  })();
  const prefix = sliceProjection(projection, prefixStart, start);
  const suffix = sliceProjection(projection, end, suffixEnd);

  const origin = {
    schema: 'md-text-quote@1',
    docId: options.docId,
    ...(options.workspaceRelPath !== undefined ? { workspaceRelPath: options.workspaceRelPath } : {}),
    revisionSha256: projection.revisionSha256,
    projectionVersion: projection.projectionVersion,
    projectionSha256: projection.projectionSha256,
    start,
    end,
    exact,
    prefix,
    suffix,
    exactSha256: await sha256Hex(exact),
    segments,
  };
  return origin;
}

function sameValue(a, b) { return canonicalJson(a === undefined ? null : a) === canonicalJson(b === undefined ? null : b); }

/**
 * Validate an origin against a projection; returns {ok, errors[]} (never mutates).
 * A1.3: rebuild every segment from the current T and compare blockId, blockType,
 * range, cell and sourceLines — never trust sidecar-declared location metadata.
 * options.docId / options.workspaceRelPath (when supplied by the host) are
 * compared as well; docId is always required on the origin.
 */
export async function validateOrigin(projection, origin, options = {}) {
  const errors = [];
  const fail = (message) => errors.push(message);
  if (!origin || origin.schema !== 'md-text-quote@1') fail('schema');
  if (!origin || origin.projectionVersion !== projection.projectionVersion) fail('projectionVersion');
  if (!origin || origin.projectionSha256 !== projection.projectionSha256) fail('projectionSha256');
  if (!origin || origin.revisionSha256 !== projection.revisionSha256) fail('revisionSha256');
  if (!origin || typeof origin.docId !== 'string' || origin.docId.length === 0) fail('docId');
  if (options.docId !== undefined && origin && origin.docId !== options.docId) fail('docId');
  if (options.workspaceRelPath !== undefined && origin && origin.workspaceRelPath !== undefined
    && origin.workspaceRelPath !== options.workspaceRelPath) fail('workspaceRelPath');
  if (!origin || !Number.isInteger(origin.start) || !Number.isInteger(origin.end)) {
    fail('range'); return { ok: false, errors };
  }
  const index = ensureProjectionIndex(projection);
  if (origin.start < 0 || origin.end <= origin.start || origin.end > index.codePointLength) {
    fail('range'); return { ok: false, errors };
  }
  let rebuilt;
  try {
    rebuilt = await createOrigin(projection, {
      docId: origin.docId,
      ...(origin.workspaceRelPath !== undefined ? { workspaceRelPath: origin.workspaceRelPath } : {}),
      start: origin.start, end: origin.end,
    });
  } catch (error) {
    fail(error && error.code ? error.code : 'selection');
    return { ok: false, errors };
  }
  if (origin.exact !== rebuilt.exact) fail('exact');
  if (origin.exactSha256 !== rebuilt.exactSha256) fail('exactSha256');
  if (codePointLength(origin.exact) !== codePointLength(rebuilt.exact)) fail('exact-length');
  if (origin.prefix !== undefined && origin.prefix !== rebuilt.prefix) fail('prefix');
  if (origin.suffix !== undefined && origin.suffix !== rebuilt.suffix) fail('suffix');
  const segments = Array.isArray(origin.segments) ? origin.segments : [];
  if (segments.length === 0) fail('segments-empty');
  if (segments.length !== rebuilt.segments.length) fail('segments-count');
  for (let i = 0; i < Math.min(segments.length, rebuilt.segments.length); i += 1) {
    const got = segments[i] || {};
    const want = rebuilt.segments[i];
    for (const key of ['start', 'end', 'exact', 'blockId', 'blockType', 'localStart', 'localEnd']) {
      if (got[key] !== want[key]) fail(`segment-${i}-${key}`);
    }
    if (!sameValue(got.cell, want.cell)) fail(`segment-${i}-cell`);
    if (!sameValue(got.sourceLines, want.sourceLines)) fail(`segment-${i}-sourceLines`);
  }
  return { ok: errors.length === 0, errors };
}

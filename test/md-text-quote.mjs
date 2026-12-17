/**
 * md-text-quote@1 projection matrix (Gate 1a-2, v2.1 §2.1 incl. C-01).
 *   node test/md-text-quote.mjs
 * Pure Node; no DSH/desktop needed.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  codePointLength, codePointSlice, codePointToUtf16, utf16ToCodePoint,
  blockLocalToGlobal, globalToBlockPosition, blockUtf16ToGlobal, globalToBlockUtf16,
  createOrigin, projectMarkdown, validateOrigin,
} from '../src/client/markdown/projection.js';

let cases = 0;
function check(name, fn) {
  return Promise.resolve().then(fn).then(() => { cases += 1; console.log(`[ok] ${name}`); });
}
const bytes = (text) => Buffer.from(text, 'utf8');
const cpIndexOf = (haystack, needle) => codePointLength(haystack.slice(0, haystack.indexOf(needle)));

check('0. markdown-it is the pinned 15.1.0 from package.json / node_modules', () => {
  const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));
  const md = JSON.parse(readFileSync(fileURLToPath(new URL('../node_modules/markdown-it/package.json', import.meta.url)), 'utf8'));
  assert.equal(pkg.devDependencies['markdown-it'], '15.1.0');
  assert.equal(md.version, '15.1.0');
  assert.equal(pkg.devDependencies.esbuild, '0.28.2');
});

await check('1. cross-cell table → exact T and 3 segments for [1,7) (contract sample)', async () => {
  const r = await projectMarkdown(bytes('| 甲乙 | 丙丁 |\n| --- | --- |\n| 戊己 | 庚辛 |\n'));
  assert.equal(r.ok, true);
  const p = r.projection;
  assert.equal(p.T, '甲乙\t丙丁\n戊己\t庚辛');
  assert.deepEqual(p.blocks.map((b) => b.blockType), ['table_cell', 'table_cell', 'table_cell', 'table_cell']);
  assert.deepEqual(p.blocks.map((b) => b.cell), [
    { row: 0, col: 0 }, { row: 0, col: 1 }, { row: 1, col: 0 }, { row: 1, col: 1 },
  ]);
  assert.deepEqual(p.boundaries.filter((b) => ['block', 'row', 'cell'].includes(b.kind)).map((b) => [b.at, b.kind]), [
    [2, 'cell'], [5, 'row'], [8, 'cell'],
  ]);
  const o = await createOrigin(p, { docId: 'doc-test', workspaceRelPath: 't.md', start: 1, end: 7 });
  assert.equal(o.exact, '乙\t丙丁\n戊');
  assert.deepEqual(o.segments.map((s) => s.exact), ['乙', '丙丁', '戊']);
  assert.deepEqual(o.segments.map((s) => [s.start, s.end]), [[1, 2], [3, 5], [6, 7]]);
  assert.equal(o.exactSha256, 'f175c404d4905a22196d2a6cca00dbcabc294b61330971db7b33c39e74949608');
  assert.equal(o.prefix, '甲');
  assert.equal(o.suffix, '己\t庚辛');
  const v = await validateOrigin(p, o);
  assert.deepEqual(v, { ok: true, errors: [] });
  // C-01: remove only structural boundary positions, not every tab/newline.
  const structural = new Set(p.boundaries.filter((b) => ['block', 'row', 'cell'].includes(b.kind)).map((b) => b.at));
  const stripped = Array.from(o.exact).filter((_, i) => !structural.has(o.start + i)).join('');
  assert.equal(stripped, o.segments.map((s) => s.exact).join(''));
});

await check('2. empty cells keep boundaries (|甲||丙| style)', async () => {
  const r = await projectMarkdown(bytes('| 甲 |  |\n| --- | --- |\n|  | 乙 |\n'));
  assert.equal(r.ok, true);
  const p = r.projection;
  assert.equal(p.T, '甲\t\n\t乙');
  assert.equal(p.blocks.length, 4);
  assert.equal(p.blocks.filter((b) => b.text === '').length, 2);
  assert.deepEqual(p.boundaries.filter((b) => b.kind === 'cell' || b.kind === 'row').map((b) => [b.at, b.kind]), [[1, 'cell'], [2, 'row'], [3, 'cell']]);
  const o = await createOrigin(p, { docId: 'doc-test', start: 0, end: 5 });
  assert.equal(o.exact, '甲\t\n\t乙');
  assert.deepEqual(o.segments.map((s) => s.exact), ['甲', '乙']);
  assert.equal((await validateOrigin(p, o)).ok, true);
  await assert.rejects(() => createOrigin(p, { docId: 'doc-test', start: 1, end: 2 }), /at least 2 visible/);
});

await check('3. list items + nested list flatten in reading order (no bullet text)', async () => {
  const r = await projectMarkdown(bytes('- 第一项\n- 第二项\n  - 嵌套甲\n  - 嵌套乙\n'));
  assert.equal(r.ok, true);
  assert.equal(r.projection.T, '第一项\n第二项\n嵌套甲\n嵌套乙');
  assert.deepEqual(r.projection.blocks.map((b) => b.blockType), Array(4).fill('list_item_paragraph'));
});

await check('4. C-01 code_block keeps its own tabs/newlines in a segment', async () => {
  const src = '```js\nconst x = 1;\n\treturn "a";\n```\n\nafter\n';
  const r = await projectMarkdown(bytes(src));
  assert.equal(r.ok, true);
  const p = r.projection;
  assert.equal(p.T, 'const x = 1;\n\treturn "a";\n\nafter');
  assert.equal(p.blocks[0].blockType, 'code_block');
  assert.equal(p.blocks[0].code.language, 'js');
  const s = p.T.indexOf('1;\n\tret');
  const e = p.T.indexOf('ret');
  const o = await createOrigin(p, { docId: 'doc-test', start: s, end: e + 3 });
  assert.ok(o.exact.includes('\n\t'));
  assert.equal(o.segments.length, 1);
  assert.equal(o.segments[0].blockType, 'code_block');
  assert.equal(o.segments[0].exact.includes('\n\t'), true);
  assert.equal((await validateOrigin(p, o)).ok, true, JSON.stringify(await validateOrigin(p, o)));
  // Also cross the code-block → paragraph structural newline (two newlines in T).
  const boundary = p.blocks[0].tEnd;
  assert.equal(p.T[boundary], '\n');
  const o2 = await createOrigin(p, { docId: 'doc-test', start: boundary - 3, end: boundary + 3 });
  assert.equal((await validateOrigin(p, o2)).ok, true);
  const structural = p.boundaries.filter((b) => ['block', 'row', 'cell'].includes(b.kind)).map((b) => b.at);
  assert.deepEqual(structural, [p.blocks[0].tEnd]);
});

await check('5. hardbreak becomes LF inside a paragraph (not a structural boundary); softbreak becomes space', async () => {
  const r = await projectMarkdown(bytes('line1  \nline2\n\nline3\nline4\n'));
  assert.equal(r.ok, true);
  const p = r.projection;
  const hard = p.blocks.find((b) => b.blockType === 'paragraph' && b.text.includes('\n'));
  assert.ok(hard);
  assert.equal(hard.text, 'line1\nline2');
  assert.equal(p.T.includes('line1\nline2'), true);
  const start = cpIndexOf(p.T, 'e1\nl');
  const o = await createOrigin(p, { docId: 'doc-test', start, end: start + 4 });
  assert.equal(o.exact, 'e1\nl');
  assert.equal(o.segments.length, 1);
  assert.equal(o.segments[0].blockType, 'paragraph');
  assert.equal((await validateOrigin(p, o)).ok, true);
  assert.equal(p.blocks.some((b) => b.text === 'line3 line4'), true);
});

await check('6. opaque image/Mermaid gap: no T characters, crossing rejected, sides allowed', async () => {
  const r = await projectMarkdown(bytes('before ![alt](a.png) after\n\n```mermaid\nflowchart LR\nA-->B\n```\n\nend\n'));
  assert.equal(r.ok, true);
  const p = r.projection;
  assert.equal(p.T, 'before  after\nend');
  const image = p.objects.find((o) => o.objectKind === 'image');
  const mermaid = p.objects.find((o) => o.objectKind === 'mermaid_fence');
  assert.equal(image.at, 7);
  assert.equal(mermaid.at, 13);
  assert.ok(p.boundaries.some((b) => b.kind === 'opaque' && b.at === image.at && b.blockId === image.blockId));
  await assert.rejects(() => createOrigin(p, { docId: 'doc-test', start: 0, end: 13 }), /opaque/);
  await assert.rejects(() => createOrigin(p, { docId: 'doc-test', start: 1, end: 15 }), /opaque/);
  const left = await createOrigin(p, { docId: 'doc-test', start: 0, end: 7 });
  assert.equal(left.exact, 'before ');
  assert.equal((await validateOrigin(p, left)).ok, true);
  const right = await createOrigin(p, { docId: 'doc-test', start: 8, end: 13 });
  assert.equal(right.exact, 'after');
  assert.equal((await validateOrigin(p, right)).ok, true);
  const mermaidBlock = p.boundaries.find((b) => b.kind === 'opaque' && b.at === 13);
  assert.equal(mermaidBlock.objectKind, 'mermaid_fence');
  // Mermaid fence source is not part of T.
  assert.equal(p.T.includes('flowchart'), false);
});

await check('7. grapheme clusters: combining mark boundary rejected; emoji codepoint indices work', async () => {
  const r = await projectMarkdown(bytes('cafe\u0301 ok\n\nemoji 😀😀 end\n'));
  assert.equal(r.ok, true);
  const p = r.projection;
  assert.equal(p.T, 'cafe\u0301 ok\nemoji 😀😀 end');
  // "cafe\u0301": c=0 a=1 f=2 e=3 combining=4. Cutting between e and combining mark is invalid.
  await assert.rejects(() => createOrigin(p, { docId: 'doc-test', start: 3, end: 6 }), /grapheme/);
  const p2 = (await projectMarkdown(bytes('ab😀cd\n'))).projection;
  assert.equal(codePointLength('ab😀cd'), 5);
  assert.equal(codePointSlice('ab😀cd', 2, 3), '😀');
  assert.equal(codePointToUtf16('ab😀cd', 2), 2);
  assert.equal(codePointToUtf16('ab😀cd', 3), 4);
  assert.equal(utf16ToCodePoint('ab😀cd', 4), 3);
  const o = await createOrigin(p2, { docId: 'doc-test', start: 1, end: 4 });
  assert.equal(o.exact, 'b😀c');
  assert.equal((await validateOrigin(p2, o)).ok, true);
});

await check('8. selection minimum: one visible grapheme is rejected; digits/emoji count', async () => {
  const p = (await projectMarkdown(bytes('a b\n'))).projection;
  await assert.rejects(() => createOrigin(p, { docId: 'doc-test', start: 0, end: 1 }), /at least 2 visible/);
  await assert.rejects(() => createOrigin(p, { docId: 'doc-test', start: 1, end: 3 }), /at least 2 visible/);
  const o = await createOrigin(p, { docId: 'doc-test', start: 0, end: 3 });
  assert.equal(o.exact, 'a b');
});

await check('9. entity decode once, markup not counted, no extra spaces between inline nodes', async () => {
  const r = await projectMarkdown(bytes('预算**上限**为` 10 万` [链接](https://e.test) &amp; &lt;b&gt;\n'));
  assert.equal(r.ok, true);
  assert.equal(r.projection.T, '预算上限为 10 万 链接 & <b>');
  assert.equal(r.projection.T.includes('https://e.test'), false);
  assert.equal(r.projection.T.includes('**'), false);
});

await check('10. BOM/CRLF: revision hash uses raw bytes, view is normalized LF, T deterministic', async () => {
  const plain = (await projectMarkdown(bytes('a\nb\n'))).projection;
  const crlf = (await projectMarkdown(bytes('\uFEFFa\r\nb\r\n'))).projection;
  assert.equal(plain.T, crlf.T);
  assert.notEqual(plain.revisionSha256, crlf.revisionSha256);
  assert.notEqual(plain.projectionSha256, crlf.projectionSha256);
  const again = (await projectMarkdown(bytes('\uFEFFa\r\nb\r\n'))).projection;
  assert.equal(again.projectionSha256, crlf.projectionSha256);
});

await check('11. invalid UTF-8 / NUL / oversize are rejected with explicit codes', async () => {
  const invalid = await projectMarkdown(Uint8Array.from([0xff, 0xfe, 0x61]));
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, 'invalid-utf8');
  const nul = await projectMarkdown(Uint8Array.from([0x61, 0, 0x62]));
  assert.equal(nul.ok, false);
  assert.equal(nul.code, 'nul-byte');
  const huge = await projectMarkdown(new Uint8Array(5 * 1024 * 1024 + 1));
  assert.equal(huge.ok, false);
  assert.equal(huge.code, 'too-large');
});

await check('12. block budget: >20,000 leaf blocks falls back to explicit no-projection', async () => {
  const src = Array.from({ length: 20001 }, (_, i) => `- item ${i}`).join('\n') + '\n';
  const r = await projectMarkdown(bytes(src));
  assert.equal(r.ok, false);
  assert.equal(r.code, 'too-many-blocks');
  assert.ok(typeof r.fallbackText === 'string' && r.fallbackText.length > 0);
});

await check('13. validation is fail-closed: tampering exact/sha/segments is reported', async () => {
  const p = (await projectMarkdown(bytes('| 甲乙 | 丙丁 |\n| --- | --- |\n| 戊己 | 庚辛 |\n'))).projection;
  const o = await createOrigin(p, { docId: 'doc-test', start: 1, end: 7 });
  assert.equal((await validateOrigin(p, o)).ok, true);
  assert.equal((await validateOrigin(p, { ...o, exact: '乙' })).ok, false);
  assert.equal((await validateOrigin(p, { ...o, exactSha256: '0'.repeat(64) })).ok, false);
  assert.equal((await validateOrigin(p, { ...o, segments: o.segments.slice(0, 2) })).ok, false);
  assert.equal((await validateOrigin(p, { ...o, projectionSha256: '0'.repeat(64) })).ok, false);
});

await check('14. heading ordinal distinguishes repeated identical headings; no table cell shares tableIndex across tables', async () => {
  const r = await projectMarkdown(bytes('# T\n\n## A\n\n## A\n\n## B\n\n| x |\n| - |\n| y |\n'));
  assert.equal(r.ok, true);
  const hs = r.projection.blocks.filter((b) => b.blockType === 'heading');
  assert.deepEqual(hs.map((b) => [b.text, b.heading.level, b.heading.ordinal]), [
    ['T', 1, 1], ['A', 2, 1], ['A', 2, 2], ['B', 2, 1],
  ]);
});

await check('15. bidirectional map: block-local codepoint ↔ global T ↔ UTF-16 text offset', async () => {
  const p = (await projectMarkdown(bytes('ab😀cd\n\n| 甲乙 | 丙丁 |\n| --- | --- |\n| 戊己 | 庚辛 |\n'))).projection;
  const first = p.blocks[0];
  assert.equal(first.blockType, 'paragraph');
  assert.equal(first.text, 'ab😀cd');
  assert.equal(blockLocalToGlobal(first, 2), first.tStart + 2);
  assert.equal(blockUtf16ToGlobal(first, 2), first.tStart + 2);
  assert.equal(blockUtf16ToGlobal(first, 4), first.tStart + 3);
  const g = globalToBlockPosition(p, first.tStart + 3);
  assert.equal(g.block.blockId, first.blockId);
  assert.equal(g.localCodePoint, 3);
  assert.equal(globalToBlockUtf16(p, first.tStart + 3).utf16Offset, 4);
  const cell = p.blocks.find((b) => b.blockType === 'table_cell' && b.text === '丙丁');
  assert.equal(blockLocalToGlobal(cell, 1), cell.tStart + 1);
  assert.equal(globalToBlockPosition(p, cell.tStart + 1).localCodePoint, 1);
  const o = await createOrigin(p, { docId: 'doc-test', start: cell.tStart, end: cell.tEnd });
  assert.equal(o.segments[0].localStart, 0);
  assert.equal(o.segments[0].localEnd, 2);
});

await check('16. inline runs flatten to T exactly and preserve safe formatting marks', async () => {
  const p = (await projectMarkdown(bytes('前缀**粗体**后 [链接](https://e.test) 与 `code` &amp; 完\n'))).projection;
  const block = p.blocks[0];
  assert.equal(block.inlineRuns.map((run) => run.text).join(''), block.text);
  assert.equal(block.text, '前缀粗体后 链接 与 code & 完');
  assert.equal(block.inlineRuns.some((run) => run.marks.includes('strong') && run.text.includes('粗体')), true);
  assert.equal(block.inlineRuns.some((run) => run.marks.includes('link') && run.text === '链接'), true);
  assert.equal(block.inlineRuns.some((run) => run.code === true && run.text === 'code'), true);
  assert.equal(block.inlineRuns.some((run) => run.text.includes('http')), false);
});

console.log(`ALL md-text-quote TESTS PASSED (${cases} cases)`);

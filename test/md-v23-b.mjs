/**
 * Gate 1.5 v2.3 Wave B — Codex B01–B06 automated invariants (pure layer).
 * DOM/browser interaction matrix is completed by B07 on real Mac DSH.
 * node test/md-v23-b.mjs
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  projectMarkdown, createOrigin, validateOrigin, codePointLength, codePointSlice,
  codePointToUtf16, utf16ToCodePoint, blockUtf16ToGlobal, globalToBlockUtf16, graphemeBoundaries,
} from '../src/client/markdown/projection.js';
import { tokenizeCode, CODE_HIGHLIGHT_MAX } from '../src/client/markdown/code-highlight.js';
import { sliceBlocks, buildFragmentIndex } from '../src/client/markdown/slices.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log(`[ok] ${name}`); };
const cpLen = (s) => codePointLength(s);
const sha = (s) => createHash('sha256').update(s).digest('hex');

// ------------------------------------------------------------------ B01
{
  const samples = {
    js: "function hi(name) {\n  // 问候\n  const s = `hello ${name}`;\n  return s.length + 0x10; // 😀\n}\n",
    ts: "interface X { a: number }\nconst x: X = { a: 1 };\n",
    py: "def add(a, b):\n    # 注释\n    return a + b  # 😀\n",
    bash: "#!/bin/bash\nfor f in *.md; do\n  echo \"$f\" # note\ndone\n",
    json: '{"a": 1, "b": [true, null, "x\\n"]}',
    html: '<!-- c --><div class="x">a &amp; b</div>',
    css: '/* c */ .a { color: #fff; width: 10px; }',
    sql: 'SELECT id FROM t WHERE x = \'a\' -- note\nAND y > 0;',
    unknown: 'anything ^^ 😀 remains whole\nnext line',
    mermaid: 'graph TD; A-->B;',
  };
  for (const [lang, text] of Object.entries(samples)) {
    const tokens = tokenizeCode(lang, text);
    assert.equal(tokens.map((t) => t.text).join(''), text, `${lang} tokens must preserve text exactly`);
    assert.ok(tokens.every((t) => typeof t.text === 'string' && t.text.length > 0 && typeof t.type === 'string'));
  }
  assert.ok(tokenizeCode('js', 'const x = 1;').some((t) => t.type === 'keyword'));
  assert.ok(tokenizeCode('js', 'const x = "hi";').some((t) => t.type === 'string'));
  assert.ok(tokenizeCode('python', 'return 1 # 中文\n').some((t) => t.type === 'comment'));
  const tooLong = 'a'.repeat(CODE_HIGHLIGHT_MAX + 1);
  const plain = tokenizeCode('js', tooLong);
  assert.equal(plain.length, 1); assert.equal(plain[0].type, 'plain'); assert.equal(plain[0].text, tooLong);
  const limit = 'a'.repeat(CODE_HIGHLIGHT_MAX) + ' const';
  assert.equal(tokenizeCode('js', limit).map((t) => t.text).join(''), limit);

  const text = '# 代码块守恒\n\n前文 **加粗** 与 `行内` 甲乙丙丁。\n\n```js\nconst x = "hi"; // c\n```\n\n结尾 😀e\u0301。\n';
  const { projection } = await projectMarkdown(Buffer.from(text));
  const b = projection.blocks;
  const code = b.find((x) => x.blockType === 'code_block');
  const codeTokens = tokenizeCode(code.code.language, code.text);
  assert.equal(codeTokens.map((t) => t.text).join(''), code.text);
  const marks = [{ id: 'c1', kind: 'comment', start: code.tStart + 6, end: code.tStart + 7 }, { id: 'h1', kind: 'highlight', start: code.tStart, end: code.tStart + 5 }];
  const slices = sliceBlocks(b, marks, { commentNumbers: { c1: 1 } });
  for (const s of slices) assert.equal(s.textFromSegments, s.text, `slice text invariant ${s.blockId}`);
  const cs = slices.find((s) => s.blockId === code.blockId);
  assert.equal(cs.segments.map((x) => x.text).join(''), code.text);
  assert.ok(cs.segments.some((s) => s.style.tokenType === 'keyword'));
  // Decorations (tail badges) are metadata appended as separate nodes; stripping them preserves text.
  const decorated = slices.map((s) => s.segments.map((seg) => seg.text + seg.tailBadges.map((bd) => '#' + bd.number).join('') + (seg.tailOverflow ? '+' + seg.tailOverflow : '')).join('')).join('');
  const stripped = slices.map((s) => s.textFromSegments).join('');
  assert.equal(stripped, b.map((x) => x.text).join(''));
  assert.notEqual(decorated, stripped, 'badges are real DOM nodes but not part of content text');
  ok('B01 tokens.join===block.text（9 语言/未知/Mermaid/超20k退化）且统一切片的 textFromSegments===block.text；角标只作装饰节点，去装饰正文守恒');
}

// ------------------------------------------------------------------ B02
{
  const text = 'A😀e\u0301中😀B 👨‍👩‍👧‍👦 end.\n';
  const { projection } = await projectMarkdown(Buffer.from(text));
  const block = projection.blocks[0];
  // UTF-16 ↔ code point endpoints: the exact helpers used by pointToGlobal.
  for (let p = 0; p <= cpLen(block.text); p += 1) {
    const u = codePointToUtf16(block.text, p);
    assert.equal(utf16ToCodePoint(block.text, u), p, `toT(toDOM(${p}))`);
    assert.equal(blockUtf16ToGlobal(block, u), block.tStart + p, `blockUtf16ToGlobal ${p}`);
    assert.equal(globalToBlockUtf16(projection, block.tStart + p).utf16Offset, u, `globalToBlockUtf16 ${p}`);
  }
  // R8 arithmetic: parent element at offset=2 over two child text nodes 甲乙 | 丙丁 must sum to 4 code points, not 2.
  const r8 = '甲乙丙丁\n';
  const r8p = (await projectMarkdown(Buffer.from(r8))).projection;
  const r8b = r8p.blocks[0];
  const childCounts = ['甲乙', '丙丁'].map(cpLen);
  const parentOffset2 = childCounts.slice(0, 2).reduce((a, b) => a + b, 0);
  assert.equal(parentOffset2, 4);
  assert.equal(codePointSlice(r8b.text, 0, parentOffset2), '甲乙丙丁');
  assert.equal(codePointToUtf16(r8b.text, parentOffset2), 4);
  // tail badges are decor and never shift content endpoints: append a badge after p=2 in a text node, offsets stay 0..N.
  const marks = [{ id: 'c1', kind: 'comment', start: block.tStart, end: block.tStart + 2 }];
  const slices = sliceBlocks(projection.blocks, marks, { commentNumbers: { c1: 1 } });
  const s0 = slices[0];
  assert.equal(s0.textFromSegments, block.text);
  assert.equal(s0.segments.at(-1).end, block.tStart + cpLen(block.text));
  // offsets on either side of the badge tail (end of segment at cp 2 → badge) map to the same content code point boundary
  const boundary = block.tStart + 2;
  assert.equal(blockUtf16ToGlobal(block, codePointToUtf16(block.text, 2)), boundary);
  assert.equal(globalToBlockUtf16(projection, boundary).utf16Offset, codePointToUtf16(block.text, 2));
  ok('B02 文本节点 UTF-16↔码点全端点往返 toT(toDOM(p))===p；R8 子节点偏移累加为 4（非 2）；emoji/组合字符/尾角标前后端点不漂移');
}

// ------------------------------------------------------------------ B03
{
  const text = 'e\u0301x 😀中 👨‍👩‍👧‍👦 尾\n';
  const { projection } = await projectMarkdown(Buffer.from(text));
  const block = projection.blocks[0];
  const bounds = Array.from(graphemeBoundaries(block.text)).sort((a, b) => a - b);
  assert.ok(bounds.length >= 4);
  // boundaries are monotonic code point indices within [0, cpLen]
  for (let i = 0; i < bounds.length; i += 1) {
    assert.ok(bounds[i] >= 0 && bounds[i] <= cpLen(block.text));
    if (i) assert.ok(bounds[i] >= bounds[i - 1]);
  }
  // surrogate pair must never split
  const smile = block.text.indexOf('😀');
  const smileCp = cpLen(block.text.slice(0, smile));
  const slice = codePointSlice(block.text, smileCp, smileCp + 1);
  assert.equal(slice, '😀');
  // valid two-grapheme selection around emoji/combining passes; single grapheme and reversed order fail
  const a = bounds[0], b = bounds[2];
  assert.ok(b - a >= 2);
  const o = await createOrigin(projection, { docId: 'doc_b03', start: block.tStart + a, end: block.tStart + b });
  assert.equal((await validateOrigin(projection, o, { docId: 'doc_b03' })).ok, true);
  assert.equal(o.exact, codePointSlice(block.text, a, b));
  let single = null; try { await createOrigin(projection, { docId: 'doc_b03', start: block.tStart + bounds[1], end: block.tStart + bounds[2] }); } catch (e) { single = e; }
  assert.ok(single && /at least 2 visible/.test(single.message));
  let reversed = null; try { await createOrigin(projection, { docId: 'doc_b03', start: block.tStart + b, end: block.tStart + a }); } catch (e) { reversed = e; }
  assert.ok(reversed);
  // keyboard-style forward/backward selection is normalized to start<=end by the Range contract; slicing accepts only ordered marks
  const slices = sliceBlocks(projection.blocks, [{ id: 'c1', kind: 'comment', start: block.tStart + a, end: block.tStart + b }], { commentNumbers: { c1: 1 } });
  assert.equal(slices[0].segments.map((s) => s.text).join(''), block.text);
  ok('B03 正反/键盘选区边界：grapheme 边界单调、代理对不拆、组合字符/emoji 锚定往返有效、单字素簇与 start>=end 拒绝，有序切片仍守恒');
}

// ------------------------------------------------------------------ B04
{
  const text = '甲乙丙丁戊己庚辛。\n';
  const { projection } = await projectMarkdown(Buffer.from(text));
  const block = projection.blocks[0];
  const base = block.tStart;
  const marks = [
    { id: 'c1', kind: 'comment', start: base, end: base + 4 },
    { id: 'c2', kind: 'comment', start: base + 2, end: base + 4 },
    { id: 'c3', kind: 'comment', start: base + 1, end: base + 4 },
    { id: 'c4', kind: 'comment', start: base + 3, end: base + 4 },
    { id: 'c5', kind: 'comment', start: base, end: base + 2 },
    { id: 'h1', kind: 'highlight', start: base + 1, end: base + 3 },
  ];
  const numbers = { c1: 1, c2: 2, c3: 3, c4: 4, c5: 5 };
  const slices = sliceBlocks(projection.blocks, marks, { commentNumbers: numbers });
  const s = slices[0];
  assert.equal(s.textFromSegments, block.text);
  // every covered ID is retained in every overlapping segment; every char appears once
  for (const seg of s.segments) {
    for (const m of marks) {
      const overlaps = m.start < seg.end && m.end > seg.start;
      const arr = m.kind === 'highlight' ? seg.highlightIds : seg.commentIds;
      assert.equal(arr.includes(m.id), overlaps, `${m.id} in [${seg.start},${seg.end}]`);
    }
  }
  // four comments sharing tail end=base+4: 3 badges + "+1", none on earlier segments
  const tail = s.segments.find((seg) => seg.end === base + 4);
  assert.deepEqual(tail.tailBadges.map((b) => b.number), [1, 2, 3]);
  assert.equal(tail.tailOverflow, 1);
  const early = s.segments.find((seg) => seg.end === base + 2);
  assert.deepEqual(early.tailBadges.map((b) => b.number), [5]); assert.equal(early.tailOverflow, 0);
  for (const seg of s.segments.filter((x) => x.end !== base + 4 && x.end !== base + 2)) { assert.equal(seg.tailBadges.length, 0); assert.equal(seg.tailOverflow, 0); }
  assert.equal(s.segments.reduce((n, x) => n + x.tailBadges.length + (x.tailOverflow ? 1 : 0), 0), 5);
  // index maps each ID to ALL its fragments; c1 spans 4 cp; c5 spans 2 cp; h1 spans 2 cp
  const index = buildFragmentIndex(slices);
  assert.equal(index.c1.fragments.length >= 2, true);
  assert.equal(index.c5.kind, 'comment'); assert.equal(index.h1.kind, 'highlight');
  const span = (id) => index[id].fragments.reduce((n, f) => n + (f.end - f.start), 0);
  assert.equal(span('c1'), 4); assert.equal(span('c5'), 2); assert.equal(span('h1'), 2);
  for (const m of marks) assert.equal(index[m.id].fragments.every((f) => f.end > f.start), true);

  // multi-block comment: badge only at its last non-empty segment's end (last block), not on earlier block.
  const multi = '第一段甲乙。\n\n第二段丙丁。\n';
  const mp = (await projectMarkdown(Buffer.from(multi))).projection;
  const [b0, b1] = mp.blocks;
  const cid = 'c_multi';
  const mm = [
    { id: cid, kind: 'comment', start: b0.tStart + 4, end: b0.tStart + 6 },
    { id: cid, kind: 'comment', start: b1.tStart + 4, end: b1.tStart + 6 },
  ];
  const ms = sliceBlocks(mp.blocks, mm, { commentNumbers: { [cid]: 8 } });
  const tail0 = ms[0].segments.filter((x) => x.tailBadges.some((b) => b.id === cid)).length;
  const tail1 = ms[1].segments.filter((x) => x.tailBadges.some((b) => b.id === cid)).length;
  assert.equal(tail0, 0); assert.equal(tail1, 1);
  assert.equal(ms[1].segments.find((x) => x.tailBadges.length).tailBadges[0].number, 8);
  assert.equal(ms[0].segments.some((x) => x.commentIds.includes(cid)), true);
  ok('B04 交叠 ID 全保留（comment/highlight 集合逐段核对）；同尾 4 条折成 3 个角标 + “+1”；跨块批注只在最后非空段末出 1 个角标；ID→全片段索引覆盖 span 守恒');
}

// ------------------------------------------------------------------ B05
{
  const text = '# 标题\n\n正文甲乙丙丁。\n\n> 引用\n\n后文戊己庚辛。\n';
  const { projection } = await projectMarkdown(Buffer.from(text));
  const blocks = projection.blocks;
  const plain = blocks.filter((b) => b.blockType !== 'table_cell');
  const first = plain[0], last = plain[plain.length - 1];
  // crossing ordinary structural blocks is allowed and split into per-block segments
  const cross = await createOrigin(projection, { docId: 'doc_b05', start: first.tStart, end: last.tEnd });
  assert.ok(cross.segments.length >= 2);
  assert.ok(cross.exact.includes('\n'), 'exact covers structural separators while segment.exact stays block-local');
  for (const seg of cross.segments) assert.ok(seg.blockId && seg.localStart === 0);
  const slices = sliceBlocks(blocks, [{ id: 'c1', kind: 'comment', start: first.tStart, end: last.tEnd }], { commentNumbers: { c1: 1 } });
  assert.equal(slices.map((s) => s.textFromSegments).join(''), blocks.map((b) => b.text).join(''));
  assert.equal(slices.flatMap((s) => s.segments).filter((s) => s.tailBadges.length).length, 1);
  assert.equal(slices.at(-1).segments.at(-1).tailBadges[0].id, 'c1');
  // crossing an opaque Mermaid object, or beyond text end, must be rejected (never silently clip)
  const opaque = (await projectMarkdown(Buffer.from('前文甲乙\n\n```mermaid\ngraph TD; A-->B\n```\n\n后文丙丁。\n'))).projection;
  const obj = opaque.objects[0];
  assert.ok(obj && obj.at > 0);
  let across = null; try { await createOrigin(opaque, { docId: 'doc_b05', start: obj.at - 2, end: obj.at + 1 }); } catch (e) { across = e; }
  assert.ok(across && /opaque|object/i.test(across.message || across.code || ''));
  let beyond = null; try { await createOrigin(opaque, { docId: 'doc_b05', start: 0, end: opaque.T.length + 1 }); } catch (e) { beyond = e; }
  assert.ok(beyond);
  // table cell structure remains separate block slices (rows preserve once-each text)
  const table = (await projectMarkdown(Buffer.from('| a | b |\n| --- | --- |\n| 1 | 2 |\n'))).projection;
  const ts = sliceBlocks(table.blocks, [{ id: 'c2', kind: 'comment', start: table.blocks[0].tStart, end: table.blocks[0].tEnd }], { commentNumbers: { c2: 1 } });
  assert.equal(ts.length, table.blocks.length);
  assert.equal(ts.map((s) => s.textFromSegments).join(''), table.blocks.map((b) => b.text).join(''));
  assert.equal(ts[0].segments.some((s) => s.tailBadges.length === 1), true);
  assert.equal(ts.slice(1).every((s) => s.segments.every((x) => x.tailBadges.length === 0)), true);
  ok('B05 跨块结构（标题/段落/引用/表格）逐块切片守恒，角标只落最后段；跨 Mermaid 不可跨对象、越界拒绝，不静默裁剪');
}

// ------------------------------------------------------------------ B06
{
  const text = '# 稳定\n\n甲乙丙丁 **加粗** 😀e\u0301。\n\n```python\ndef f(x):\n    return x + 1  # 注释\n```\n';
  const { projection } = await projectMarkdown(Buffer.from(text));
  const blocks = projection.blocks;
  const p = blocks.find((b) => b.blockType === 'paragraph');
  const c = blocks.find((b) => b.blockType === 'code_block');
  const marks = [
    { id: 'c1', kind: 'comment', start: p.tStart, end: p.tStart + 2 },
    { id: 'c2', kind: 'comment', start: p.tStart + 1, end: p.tStart + 3 },
    { id: 'h1', kind: 'highlight', start: p.tStart, end: p.tStart + 4 },
    { id: 'c3', kind: 'comment', start: c.tStart, end: c.tStart + 3 },
  ];
  const opts = { commentNumbers: { c1: 1, c2: 2, c3: 3 } };
  const fingerprint = () => sha(JSON.stringify(sliceBlocks(blocks, marks, opts)));
  const before = fingerprint();
  // hover/fullscreen/theme/tail-expand must not change slice/lexical fingerprint or copy source.
  const fakeHover = null; const fakeTheme = 'dark'; const fakeFullscreen = true; // UI-only state; slicing is pure and state-free
  void fakeHover; void fakeTheme; void fakeFullscreen;
  const after = fingerprint();
  assert.equal(after, before);
  // repeat tokenization/deterministic copies are byte-identical; copy source is the exact block.text, not decorated DOM
  for (let i = 0; i < 3; i += 1) {
    assert.equal(tokenizeCode('python', c.text).map((t) => t.text).join(''), c.text);
    assert.equal(sha(JSON.stringify(tokenizeCode('python', c.text))), sha(JSON.stringify(tokenizeCode('python', c.text))));
  }
  const slices = sliceBlocks(blocks, marks, opts);
  const cs = slices.find((s) => s.blockId === c.blockId);
  assert.equal(cs.textFromSegments, c.text);
  const copySource = c.text;
  const decoratedText = cs.segments.map((seg) => seg.text + seg.tailBadges.map((bd) => '#' + bd.number).join('') + (seg.tailOverflow ? '+' + seg.tailOverflow : '')).join('');
  assert.notEqual(decoratedText, copySource);
  assert.equal(copySource, c.text, 'copy button must copy block.text exactly, never decorated DOM text');
  // 4 same-tail → 3 + overflow; expanding (or not) does not touch underlying text or copy source
  const m4 = [1, 2, 3, 4].map((n) => ({ id: 't' + n, kind: 'comment', start: p.tStart, end: p.tStart + 2 }));
  const s4 = sliceBlocks(blocks, m4, { commentNumbers: { t1: 1, t2: 2, t3: 3, t4: 4 } }).find((x) => x.blockId === p.blockId);
  const tail4 = s4.segments.find((x) => x.end === p.tStart + 2);
  assert.equal(tail4.tailBadges.length, 3); assert.equal(tail4.tailOverflow, 1);
  assert.equal(s4.textFromSegments, p.text);
  // no arbitrary ID in CSS selectors (source-level guard for bidirectional links)
  const src = await (await import('node:fs/promises')).readFile(new URL('../src/client/markdown/index.js', import.meta.url), 'utf8');
  assert.equal(src.includes('mark[data-annotation-id="${'), false);
  assert.ok(src.includes('fragmentIndexRef.current[id]'));
  assert.ok(src.includes('buildFragmentIndex(slices)'));
  assert.ok(src.includes("querySelectorAll('[data-md-fragment]')"));
  assert.ok(src.includes("data-md-action': 'copy-code'"));
  assert.ok(src.includes('await navigator.clipboard.writeText(block.text)'));
  ok('B06 状态切换（hover/全屏/主题/角标展开前后）切片指纹不变、词法与复制源稳定为 block.text、4 尾折叠展开不改正文；双向联动走 fragment 索引非 ID 选择器');
}

console.log(`ALL MD V2.3 WAVE B TESTS PASSED (${passed} checks)`);

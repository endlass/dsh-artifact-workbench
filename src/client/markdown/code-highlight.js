/**
 * Zero-dependency lexical highlighter for Markdown fenced code blocks.
 * Hard invariant: tokens.map(t => t.text).join('') === text (every code unit once, in order).
 * Unknown languages and >20,000 code-unit blocks fall back to one plain token.
 */
export const CODE_HIGHLIGHT_MAX = 20000;

const JS = new Set(('break case catch class const continue debugger default delete do else export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield async await as interface type enum implements private protected public readonly declare namespace abstract override satisfies keyof infer is true false null undefined NaN Infinity').split(' '));
const PY = new Set(('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case').split(' '));
const BASH = new Set(('if then else elif fi for while until do done case esac function in select time coproc return exit export local readonly declare typeset unset shift trap source alias unalias true false').split(' '));
const SQL = new Set(('select from where insert into values update set delete create table alter drop index join left right inner outer full on as and or not null is in like between group by order having limit offset union all distinct exists case when then else end primary key foreign references default unique check constraint view with recursive returning').split(' '));
const CSS = new Set(('important media import charset keyframes supports layer container font-face').split(' '));
const LITERALS = new Set('true false null undefined NaN Infinity'.split(' '));

function normLang(raw) {
  const l = String(raw || '').toLowerCase().trim();
  if (!l) return '';
  if (['js', 'jsx', 'mjs', 'cjs', 'javascript', 'ts', 'tsx', 'typescript'].includes(l)) return 'js';
  if (['py', 'python'].includes(l)) return 'py';
  if (['sh', 'bash', 'shell', 'zsh'].includes(l)) return 'bash';
  if (['json', 'jsonc'].includes(l)) return 'json';
  if (['html', 'xml', 'svg'].includes(l)) return 'html';
  if (['css', 'scss', 'less'].includes(l)) return 'css';
  if (['sql', 'mysql', 'postgresql', 'sqlite'].includes(l)) return 'sql';
  if (['yaml', 'yml'].includes(l)) return 'yaml';
  return '';
}

const CONFIG = {
  js: { line: ['//'], block: [['/*', '*/']], keywords: JS, literals: LITERALS, ci: false },
  py: { line: ['#'], block: [], keywords: PY, literals: new Set(['True', 'False', 'None']), ci: false },
  bash: { line: ['#'], block: [], keywords: BASH, literals: new Set(['true', 'false']), ci: false },
  json: { line: ['//'], block: [['/*', '*/']], keywords: new Set(), literals: LITERALS, ci: false },
  html: { line: [], block: [['<!--', '-->']], keywords: new Set(), literals: new Set(), ci: false },
  css: { line: [], block: [['/*', '*/']], keywords: CSS, literals: new Set(), ci: false },
  sql: { line: ['--'], block: [['/*', '*/']], keywords: SQL, literals: new Set(['null', 'true', 'false']), ci: true },
  yaml: { line: ['#'], block: [], keywords: new Set(['true', 'false', 'null', 'yes', 'no', 'on', 'off']), literals: new Set(), ci: true },
};

function isDigit(ch) { return ch >= '0' && ch <= '9'; }
function isIdentStart(ch) {
  if (!ch) return false;
  const c = ch.charCodeAt(0);
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c >= 128;
}
function isIdentPart(ch) {
  if (!ch) return false;
  return isIdentStart(ch) || isDigit(ch);
}

/**
 * @param {string} language
 * @param {string} text
 * @returns {{text:string,type:string}[]}
 */
export function tokenizeCode(language, text) {
  const src = typeof text === 'string' ? text : String(text ?? '');
  if (src.length === 0) return [];
  if (src.length > CODE_HIGHLIGHT_MAX) return [{ text: src, type: 'plain' }];
  const lang = normLang(language);
  const cfg = CONFIG[lang];
  if (!cfg) return [{ text: src, type: 'plain' }];

  const tokens = [];
  function push(s, type) {
    if (!s) return;
    if (type === 'plain' && tokens.length && tokens[tokens.length - 1].type === 'plain') {
      tokens[tokens.length - 1].text += s;
    } else {
      tokens.push({ text: s, type });
    }
  }
  let i = 0;
  while (i < src.length) {
    let matched = false;
    for (const start of cfg.line) {
      if (src.startsWith(start, i)) {
        let j = src.indexOf('\n', i + start.length);
        if (j < 0) j = src.length;
        push(src.slice(i, j), 'comment');
        i = j; matched = true; break;
      }
    }
    if (matched) continue;
    for (const pair of cfg.block) {
      if (src.startsWith(pair[0], i)) {
        let j = src.indexOf(pair[1], i + pair[0].length);
        j = j < 0 ? src.length : j + pair[1].length;
        push(src.slice(i, j), 'comment');
        i = j; matched = true; break;
      }
    }
    if (matched) continue;
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < src.length) {
        const c = src[j];
        if (c === '\\') { j += 2; continue; }
        if (c === ch) { j += 1; break; }
        if ((ch === '"' || ch === "'") && c === '\n') break;
        j += 1;
      }
      push(src.slice(i, j), 'string');
      i = j; continue;
    }
    if (isDigit(ch) || (ch === '.' && isDigit(src[i + 1]))) {
      const m = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?n?)/.exec(src.slice(i));
      if (m) { push(m[0], 'number'); i += m[0].length; continue; }
    }
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < src.length && isIdentPart(src[j])) j += 1;
      // surrogate pair at the tail should not be split
      if (j < src.length) {
        const prev = src.charCodeAt(j - 1), next = src.charCodeAt(j);
        if (prev >= 0xd800 && prev <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) j += 1;
      }
      const word = src.slice(i, j);
      const probe = cfg.ci ? word.toLowerCase() : word;
      let type = 'plain';
      if (cfg.keywords.has(probe)) type = 'keyword';
      else if (cfg.literals.has(probe) || cfg.literals.has(word)) type = 'literal';
      else {
        let k = j; while (k < src.length && (src[k] === ' ' || src[k] === '\t')) k += 1;
        if (src[k] === '(') type = 'function';
      }
      push(word, type);
      i = j; continue;
    }
    if (/\s/.test(ch)) {
      let j = i + 1;
      while (j < src.length && /\s/.test(src[j])) j += 1;
      push(src.slice(i, j), 'plain'); i = j; continue;
    }
    // punctuation: keep surrogate pairs intact
    const cc = src.charCodeAt(i);
    if (cc >= 0xd800 && cc <= 0xdbff && i + 1 < src.length) { push(src.slice(i, i + 2), 'plain'); i += 2; }
    else { push(ch, 'plain'); i += 1; }
  }
  return tokens;
}

export default tokenizeCode;

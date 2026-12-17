#!/usr/bin/env node
/**
 * CI gzip budget gate (v2.1 §2.6 / C-03).
 *
 * Fixed Node measurement: zlib.gzipSync(buf, { level: 9 }) on root client.js,
 * compared with client.js@730464a = 71,771 B.  Increment must be ≤ 102,400 B.
 *   node scripts/measure-client-gzip.mjs         print numbers, exit 1 when over budget
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASELINE = 71771; // Node zlib.gzipSync(level 9) of client.js@730464a
const BUDGET = 102400; // 100 KiB
const buf = readFileSync(join(ROOT, 'client.js'));
const gz = gzipSync(buf, { level: 9 }).length;
const delta = gz - BASELINE;
const ok = delta <= BUDGET;
console.log(JSON.stringify({
  file: 'client.js', bytes: buf.length, gzipNodeLevel9: gz,
  baselineNodeLevel9: BASELINE, delta, budget: BUDGET, ok,
  formula: 'gzipSync(client.js, level 9) - 71771 <= 102400',
}, null, 2));
if (!ok) {
  console.error(`client.js gzip increment ${delta} B exceeds the ${BUDGET} B budget`);
  process.exitCode = 1;
}

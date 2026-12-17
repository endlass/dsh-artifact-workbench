#!/usr/bin/env node
/**
 * License and dependency gate for the built client bundle (v2.1 §2.5).
 *
 * Checks:
 *   1. every package-lock entry has a permissive license from the allowlist and
 *      a SHA-512 integrity (CI installs with `npm ci`);
 *   2. every package actually bundled into client.js (esbuild metafile inputs)
 *      has a license file on disk and is listed in licenses/README.md and
 *      THIRD-PARTY-NOTICES.md;
 *   3. the build graph contains no Mermaid renderer (Mermaid entry budget = 0 B).
 *
 * Exit 1 with a concise list on any violation.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildClient } from './build-client.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ALLOWED = new Set([
  'MIT', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0',
  'PSF-2.0', 'Python-2.0', 'Zlib', 'OFL-1.1',
]);
const errors = [];
const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

for (const [path, entry] of Object.entries(lock.packages || {})) {
  if (!path) continue;
  const name = path.replace(/^.*node_modules\//, '');
  if (!entry.version) continue;
  if (!ALLOWED.has(entry.license)) errors.push(`lock license not allowed: ${name}@${entry.version} (${entry.license || 'missing'})`);
  if (!entry.integrity || !entry.integrity.startsWith('sha512-')) {
    errors.push(`lock integrity is not SHA-512: ${name}@${entry.version}`);
  }
}

// Direct devDependency packages are tooling; require their license text on disk.
for (const name of Object.keys(pkg.devDependencies || {})) {
  const dir = join(ROOT, 'node_modules', name);
  const licenses = existsSync(dir)
    ? readdirSync(dir).filter((f) => /^licen[cs]e/i.test(f) && statSync(join(dir, f)).isFile())
    : [];
  if (licenses.length === 0) errors.push(`missing license file in node_modules/${name}`);
}

// What actually lands in client.js?  Use the esbuild metafile graph.
const { metafile } = await buildClient({ write: false });
const bundled = new Set();
for (const input of Object.keys(metafile.inputs || {})) {
  const marker = 'node_modules/';
  const at = input.lastIndexOf(marker);
  if (at < 0) continue;
  const parts = input.slice(at + marker.length).split('/');
  const name = parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  bundled.add(name);
}
const notices = readFileSync(join(ROOT, 'THIRD-PARTY-NOTICES.md'), 'utf8');
const licenseIndex = readFileSync(join(ROOT, 'licenses/README.md'), 'utf8');
for (const name of [...bundled].sort()) {
  const dir = join(ROOT, 'node_modules', name);
  const manifestFile = join(dir, 'package.json');
  if (!existsSync(manifestFile)) { errors.push(`bundled package manifest missing: ${name}`); continue; }
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  if (!ALLOWED.has(manifest.license)) errors.push(`bundled license not allowed: ${name} (${manifest.license})`);
  const licenseFiles = existsSync(dir)
    ? readdirSync(dir).filter((f) => /^licen[cs]e/i.test(f) && statSync(join(dir, f)).isFile())
    : [];
  if (licenseFiles.length === 0) errors.push(`bundled package has no license file: ${name}`);
  if (!notices.includes(name)) errors.push(`THIRD-PARTY-NOTICES.md does not list bundled package: ${name}`);
  if (!licenseIndex.includes(name)) errors.push(`licenses/README.md does not list bundled package: ${name}`);
  if (/^(@?mermaid)(\/|$)|^mermaid$/i.test(name)) errors.push(`Mermaid renderer must not enter client.js: ${name}`);
}

console.log(JSON.stringify({
  ok: errors.length === 0,
  lockPackages: Object.keys(lock.packages || {}).filter(Boolean).length,
  bundledPackages: [...bundled].sort(),
  allowed: [...ALLOWED].sort(),
  errors,
}, null, 2));
if (errors.length > 0) process.exitCode = 1;

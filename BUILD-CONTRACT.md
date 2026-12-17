# BUILD-CONTRACT.md — Client build contract (Gate 1a, B-1)

> **Status: effective for Gate 1a.** This file replaces the historical
> “no build step / modify only client.js / no npm dependencies” constraints in
> `CONTRACT.md` §2 lines 7, 17–18 and 30. `CONTRACT.md` remains the historical
> milestone record for the legacy client; new work must follow this contract
> and the v2.1 handoff contract
> (`/Users/zhaoxingchen/ag/Artifact_Workbench借鉴Antigravity交互优化方案_v2.1_2026-12-17.md`).

## B-1.1 Preserve the legacy component

- The shipped pre-build `client.js` (8,042 lines, 381,273 bytes at `1a4b26a`)
  is moved, **without behavioural edits**, into
  `src/client/legacy/workbench.js` (the mechanical extraction adds only the
  module wrapper; original code is unchanged).
- Gate 1a **does not rewrite** that component. New Markdown code goes only in
  `src/client/markdown/`.
- `src/client/index.js` is the build entry. It composes the legacy module with
  the Markdown module and is the single place to add resource-type dispatch and
  shared registration lifecycle.

## B-1.2 Output and host contract

- `npm run build:client` writes the root `client.js` (generated artifact).
- Output stays a plain browser IIFE that calls
  `window.__ModuleLoader__.load({ id: 'dsh-artifact-workbench', factory(require) { ... } })`.
- React is the only external: the host passes `require`; `require('react')` is
  the only module request. No `@deepseek-ai/*` package may be imported or
  bundled. The built file is the only client entry published via
  `package.json exports["./client"]`.
- Root `client.js` is generated and must not be hand-edited. It carries a
  `/*! ... GENERATED ... */` banner; node syntax check always runs on it.

## B-1.3 Deterministic build

- Tool: `esbuild@0.28.2` (pinned exact, devDependency).
- Entry: `src/client/index.js`; output: root `client.js`; bundle, minify,
  `format=iife`, `platform=browser`, `target=es2020`, `external=react`,
  `legalComments=none`, deterministic source-tree digest banner (no timestamp,
  no machine path).
- `npm run build:client` and `node scripts/build-client.mjs --check` must produce
  byte-identical output on a clean checkout (`npm ci`), and two consecutive
  clean builds must have identical SHA-256.
- CI runs: `npm ci` → `npm run build:client` → `git diff --exit-code client.js`
  → `npm run check` → `npm run check:licenses` → `npm run measure:client`.
  A drift or failed gate fails CI.

## B-1.4 Dependencies, lockfile, licenses

- `markdown-it@15.1.0` (MIT) and `esbuild@0.28.2` (MIT) are exact
  **devDependencies**; runtime `dependencies` remain empty. The lockfile
  `package-lock.json` (lockfileVersion 3, SHA-512 integrity) is committed.
  Prefer `https://registry.npmjs.org` resolved URLs; regardless, every package
  must have `integrity: sha512-…`.
- `scripts/check-licenses.mjs` reads the lock and the esbuild metafile: every
  lockfile package license must be on the permissive allowlist (MIT, ISC,
  0BSD, BSD-2/3-Clause, Apache-2.0, PSF-2.0/Python-2.0, Zlib, OFL-1.1); every
  package actually bundled must have a license file and be listed in
  `licenses/README.md` + `THIRD-PARTY-NOTICES.md`. Mermaid must not enter the
  client bundle (entry increment budget 0 B).
- New license texts: `licenses/bsd-2-clause.txt` (entities) and
  `licenses/psf-2.0.txt` (argparse; CLI-only, not bundled).

## B-1.5 Size budget (v2.1 §2.6 — single source of truth)

- `node scripts/measure-client-gzip.mjs` uses **Node `zlib.gzipSync(buf,{level:9})`**
  and compares `client.js` with the fixed baseline
  **71,771 B** (`client.js@730464a`). Hard gate:
  `gzip9(client.js) - 71,771 <= 102,400 B (100 KiB)`.
- The script prints the formula and fails the CI job when over budget.
- CSS/text/config are not minified by this script; do not add Mermaid,
  KaTeX/rendering engines or extra markdown-it plugins in Gate 1a.

## B-1.6 Order of work (hard gate)

Gate 1a is split into four stages; do not begin a later stage until the
previous one is green and committed locally:

1. **1a-1** — this build contract, legacy extraction, build/measure/license
   scripts, engines.dsh update, **full legacy regression (23 tests incl. B-01
   identity 17 cases) all green**.
2. **1a-2** — `md-text-quote@1` projection engine + tests.
3. **1a-3** — `@3` sidecar, unified lock, append-only history/batches, md routes.
4. **1a-4** — Markdown immersive UI, selection highlight, ISession direct-send,
   macOS 0.3.0-rc.3 isolated end-to-end tests and `gate-1a-report.md`.

No push during Gate 1a; commits are local, sequential and individually
reviewable.

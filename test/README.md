# Tests

Every test is a plain `node` script (`node test/<name>.mjs`); no test runner is
required. Pure tests need the locked devDependencies from `npm ci` (markdown-it).

- `npm run check` — syntax-check every hand-written JS file.
- `npm run test:smoke` — the dependency-free subset that also runs in CI.
- `npm test` — the full suite; several tests need the local DSH desktop
  application and/or locally installed programs (see the matrix below).

## Environment requirements

| Requirement | Why | Env override |
| --- | --- | --- |
| `@deepseek-ai/libreoffice-kit` — the copy inside the DSH desktop app (a locally installed package is only a fallback) | PPTX/PDF page rendering + inventory (`inventory.py`) | `ARTIFACT_WORKBENCH_KIT` (package dir), `DSH_RESOURCES` / `ARTIFACT_WORKBENCH_RESOURCES` (DSH copy) |
| Bundled `fonts/` (Carlito, Caladea) | Western metric-compatible substitution in every render | — (ships with the repo) |
| python-pptx in the DSH runtime Python | PPTX inventory and structured edit ops | `ARTIFACT_WORKBENCH_PYTHON` |
| OS default handler (`open` / `explorer.exe` / `xdg-open`), or a known LibreOffice install as fallback | only the `open-native` dry-run test; not needed by the rest | `ARTIFACT_WORKBENCH_EDITOR` (explicit app), `ARTIFACT_WORKBENCH_LIBREOFFICE` |
| draw.io Desktop | `.drawio`/`.mmd` page rendering (`diagram-smoke`, `source-http`) | `ARTIFACT_WORKBENCH_DRAWIO` |
| Chrome/Chromium | HTML → PDF snapshots (`html-smoke`) | `ARTIFACT_WORKBENCH_CHROME` |
| bash | `test/feishu-smoke.mjs` runs a fake `lark-cli` fixture | — |

Fixtures are synthetic: `test/fixtures/deck-v1.pptx` (12-slide python-pptx test
deck), `test/fixtures/deck-v1-lort.pptx` (LibreOffice round-trip variant),
`test/fixtures/sample-report.{html,pdf}` (two-page report used for H5/PDF
pipelines). No real business documents or personal data are included.

Tests write only to OS temp directories and the plugin storage root
(`$DSH_HOME/storages/dsh-artifact-workbench`, override with
`ARTIFACT_WORKBENCH_STORAGE`).

## Matrix

| Test | CI smoke | Needs |
| --- | --- | --- |
| `fonts.mjs` | ✅ | — |
| `kit-resolution.mjs` | ✅ | — |
| `editor-assets.mjs` | ✅ | — |
| `drawio-annotations.mjs` | ✅ | — |
| `html-artifact.mjs` | ✅ | — |
| `feishu-smoke.mjs` | ✅ | bash |
| `feishu-oauth.mjs` | ✅ | — |
| `p0-regression.mjs` | ✅ | — |
| `history-immutable.mjs` | ✅ | deck fixture |
| `annotation-identity.mjs` | ✅ | — (pure `repairAnnotations` matrix) |
| `md-text-quote.mjs` | ✅ | devDependencies from `npm ci` (`markdown-it@15.1.0`) |
| `md-routes.mjs` | ✅ | Temp workspace + fake ctx (pure Node; no DSH desktop) |
| `md-mutations.mjs` | ✅ | Temp dir + pure store (G1.3 mutation matrix, no DSH desktop) |
| `md-recovery.mjs` | ✅ | Temp dir + pure store (prepared/dispatching restart drill, no DSH desktop) |
| `md-packet.mjs` | ✅ | Pure Node (ReviewPacket partition/escaping/size limit) |
| `fonts-kit.mjs` | — | LibreOffice Kit |
| `host-smoke.mjs` | — | LibreOffice Kit + python-pptx |
| `annotation-multi.mjs` | — | LibreOffice Kit |
| `annotation-concurrency.mjs` | — | LibreOffice Kit |
| `annotation-schema.mjs` | — | LibreOffice Kit |
| `edit-smoke.mjs` | — | LibreOffice Kit + python-pptx |
| `edit-http.mjs` | — | LibreOffice Kit + python-pptx |
| `pdf-smoke.mjs` | — | LibreOffice Kit |
| `pdf-http.mjs` | — | LibreOffice Kit |
| `html-smoke.mjs` | — | LibreOffice Kit + Chrome/Chromium |
| `diagram-smoke.mjs` | — | draw.io Desktop CLI |
| `source-http.mjs` | — | draw.io Desktop CLI |

`host-smoke.mjs` additionally compares a LibreOffice round-trip deck
(`deck-v1-lort.pptx`): shape ids change, so anchor repair has to fall back to
shape names. Both deck files are committed fixtures; `ARTIFACT_WORKBENCH_TEST_DECK`,
`ARTIFACT_WORKBENCH_TEST_DECK_LORT` and `ARTIFACT_WORKBENCH_TEST_PDF` /
`ARTIFACT_WORKBENCH_TEST_HTML` can point at larger local samples.

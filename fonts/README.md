# Bundled fonts

Metric-compatible substitutes for the two Microsoft Office families that
PowerPoint decks rely on. The LibreOffice Kit used by this plugin never bundles
or downloads fonts, and a standalone LibreOffice installation is no longer
required, so the plugin ships them itself.

| File | Family | Substitutes |
| --- | --- | --- |
| `Carlito-Regular.ttf`, `Carlito-Bold.ttf`, `Carlito-Italic.ttf`, `Carlito-BoldItalic.ttf` | Carlito | Calibri, Calibri Light |
| `Caladea-Regular.ttf`, `Caladea-Bold.ttf`, `Caladea-Italic.ttf`, `Caladea-BoldItalic.ttf` | Caladea | Cambria |

Chinese document fonts are **not** bundled. The Kit's default fallback groups
already map 宋体 / 黑体 / 微软雅黑 / 楷体 / 仿宋 to locally installed equivalents
(Songti SC, PingFang SC, PingFang, Noto Sans CJK SC, …), and missing families
are reported to the client as the "缺字体" chip.

## Why these two

`Carlito` and `Caladea` are the metric-compatible clones of `Calibri` and
`Cambria`; Arial / Times New Roman / Courier New already exist on macOS and
Windows, so Liberation is not bundled. With the same advance widths, line
breaks and page counts match PowerPoint far more closely than a generic
substitute, which matters because annotation anchors are computed from the
rendered page geometry.

## Provenance

The files are the copies shipped with LibreOffice 25.x for Windows
(`C:\Windows\Fonts`, installed by the LibreOffice MSI). Upstream releases are
identical; when refreshing, take them from
<https://github.com/google/fonts/tree/main/ofl/carlito> and
<https://github.com/google/fonts/tree/main/ofl/caladea>.

SHA-256 (`sha256sum` order: hash, bytes, file):

```text
74eda4fc5ffba0d8dc4aa76d41499f5ab76168d9ed6141c6417064c6244db9b6   58892  Caladea-Bold.ttf
f47a35ad6cd0efa9914d93f9d03c93e30c55da43674bccfabac73b3c0d522c01   61828  Caladea-BoldItalic.ttf
9c968bf60ba1e851cdfea77c71e3540c57792f77482dd241acc29d1425569c4e   61860  Caladea-Italic.ttf
d2f6cad33f191e65b68bd74e6d4f7708080a41b32db635866109df3090265d91   58964  Caladea-Regular.ttf
0f62ab34ad5d079a0a28fac01bcf7c7a724a4db4d6cb99cab9cabff382fbb80f  690516  Carlito-Bold.ttf
380764b6898d7b73ceae6384b2958b196d2a0428962ef3adf138d27947228666  816716  Carlito-BoldItalic.ttf
718a0663864d37a4868220a19b9668a5fe10a46197f6df367b4c2c30c04c026c  623416  Carlito-Italic.ttf
b4ff23ba370cc95a3c349336b73f9c28514a1371210f89832efc85c4b1ea7131  635996  Carlito-Regular.ttf
```

`test/fonts.mjs` verifies that all eight files are present, parse as SFNT and
declare the expected family name; `lib/fonts.mjs#fontFingerprint()` hashes them
into the render cache key (`test/fonts.mjs` also covers that contract).

## Licenses

- **Carlito** — Copyright (c) 2010-2013 by tyPoland Łukasz Dziedzic with Reserved
  Font Name "Carlito", SIL Open Font License 1.1 (`../licenses/OFL-1.1.txt`).
  The files are redistributed unmodified.
- **Caladea** — Copyright (c) 2012 Huerta Tipográfica, Apache License 2.0
  (`../licenses/apache-2.0.txt`).

Adding or replacing files changes the render cache fingerprint, so existing
cached pages are re-rendered on the next open (see `lib/render.mjs`).

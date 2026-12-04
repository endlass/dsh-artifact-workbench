import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, posix, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

import { configuredPath } from './util.mjs';

/**
 * Font supply for the bundled LibreOffice Kit.
 *
 * The Kit never bundles or downloads fonts: it indexes directories, then hands
 * the selected original font files to the engine. A standalone LibreOffice
 * installation used to supply the metric-compatible families (Carlito,
 * Caladea, Liberation) for free; this plugin ships the two that matter for
 * Office decks so rendering no longer depends on that installation.
 *
 * `fonts/` is scanned first, then the platform's system directories and the
 * Microsoft Office font locations. Passing `fontDirectories` to the Kit is a
 * **whole-list replacement** (it also disables the Kit's own Office discovery),
 * which is why this module repeats those directory lists instead of passing
 * only the bundled one.
 */

export const PLUGIN_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const FONTS_DIR = join(PLUGIN_ROOT, 'fonts');

/** Families shipped in `fonts/` and the Office families they stand in for. */
export const BUNDLED_FAMILIES = [
  { family: 'Carlito', substitutes: ['Calibri', 'Calibri Light'], license: 'OFL-1.1' },
  { family: 'Caladea', substitutes: ['Cambria'], license: 'Apache-2.0' },
];

/** Files every install must ship; used by the diagnostics and the tests. */
export const BUNDLED_FILES = [
  'Carlito-Regular.ttf',
  'Carlito-Bold.ttf',
  'Carlito-Italic.ttf',
  'Carlito-BoldItalic.ttf',
  'Caladea-Regular.ttf',
  'Caladea-Bold.ttf',
  'Caladea-Italic.ttf',
  'Caladea-BoldItalic.ttf',
];

let fingerprintCache = null;

function hashBytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Absolute paths of the bundled font files, sorted. Missing directory ⇒ []. */
export function bundledFontFiles() {
  try {
    return readdirSync(FONTS_DIR)
      .filter((name) => /\.(ttf|otf)$/i.test(name))
      .sort()
      .map((name) => join(FONTS_DIR, name));
  } catch {
    return [];
  }
}

/**
 * Stable identity of the bundled font set (file names, sizes and contents).
 * Render caches must include it: different fonts mean different line breaks,
 * page counts and annotation anchors for the same deck bytes.
 */
export function fontFingerprint() {
  if (fingerprintCache !== null) return fingerprintCache;
  const hash = createHash('sha256');
  for (const file of bundledFontFiles()) {
    const name = file.slice(FONTS_DIR.length + 1);
    let size = 0;
    try {
      size = statSync(file).size;
    } catch {
      continue;
    }
    hash.update(`${name}\u0000${size}\u0000`);
    try {
      hash.update(hashBytes(readFileSync(file)));
    } catch {
      hash.update('unreadable');
    }
    hash.update('\u0000');
  }
  fingerprintCache = hash.digest('hex');
  return fingerprintCache;
}

/**
 * Directories the Kit scans by default (mirrors
 * `systemFontDirectories()` of @deepseek-ai/libreoffice-kit 0.2.5). Keep this in
 * sync when the Kit changes its defaults; the module-level comment in
 * `lib/render.mjs` records the version it was written against.
 */
export function systemFontDirectories(platform = process.platform, home = homedir(), env = process.env) {
  if (platform === 'win32') {
    return [
      win32.join(env.SystemRoot ?? 'C:\\Windows', 'Fonts'),
      win32.join(env.LOCALAPPDATA ?? win32.join(home, 'AppData', 'Local'), 'Microsoft', 'Windows', 'Fonts'),
    ];
  }
  if (platform === 'darwin') {
    return [
      '/System/Library/Fonts',
      '/Library/Fonts',
      posix.join(home, 'Library/Fonts'),
      ...mobileAssetFontDirectories('/System/Library/AssetsV2'),
    ];
  }
  const shared = (env.XDG_DATA_DIRS ?? '/usr/local/share:/usr/share').split(':').filter(Boolean);
  return [
    ...new Set([
      ...shared.map((base) => posix.join(base, 'fonts')),
      posix.join(home, '.fonts'),
      posix.join(env.XDG_DATA_HOME ?? posix.join(home, '.local/share'), 'fonts'),
    ]),
  ];
}

/** macOS publishes downloadable system fonts under MobileAsset roots. */
function mobileAssetFontDirectories(assets) {
  try {
    return readdirSync(assets)
      .filter((name) => /^com_apple_MobileAsset_Font\d*$/.test(name))
      .sort()
      .map((name) => posix.join(assets, name));
  } catch {
    return [];
  }
}

/**
 * Microsoft Office font locations (mirrors `officeFontFiles()` of the Kit).
 * Passing `fontDirectories` disables the Kit's own Office discovery, so these
 * have to be listed here to keep Office-shipped families (DengXian, YaHei, …)
 * available on machines that have Office but no standalone LibreOffice.
 */
export function officeFontDirectories(platform = process.platform, home = homedir(), env = process.env) {
  if (platform === 'darwin') {
    return [
      '/Applications/Microsoft Word.app/Contents/Resources/DFonts',
      posix.join(home, 'Applications/Microsoft Word.app/Contents/Resources/DFonts'),
      posix.join(home, 'Library/Group Containers/UBF8T346G9.Office/FontCache'),
    ];
  }
  if (platform === 'win32') {
    return [
      env.ProgramFiles ? win32.join(env.ProgramFiles, 'Microsoft Office', 'root', 'vfs', 'Fonts', 'private') : null,
      env['ProgramFiles(x86)'] ? win32.join(env['ProgramFiles(x86)'], 'Microsoft Office', 'root', 'vfs', 'Fonts', 'private') : null,
      win32.join(env.LOCALAPPDATA ?? win32.join(home, 'AppData', 'Local'), 'Microsoft', 'FontCache'),
    ].filter(Boolean);
  }
  return [];
}

/**
 * Extra directories from `config.json` (`fonts`) or
 * `ARTIFACT_WORKBENCH_FONTS`. Accepts an array or a `path.delimiter`-separated
 * string, so a customer font pack can be layered on without editing the plugin.
 */
export function configuredFontDirectories() {
  const configured = configuredPath('fonts', 'ARTIFACT_WORKBENCH_FONTS');
  if (configured === undefined || configured === null) return [];
  const parts = Array.isArray(configured) ? configured : String(configured).split(delimiter);
  return parts
    .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
    .filter((entry) => entry.length > 0);
}

/**
 * Ordered font directories for `createConverter()`: bundled fonts win, then
 * caller-configured directories, the system, then Office. Non-existent
 * directories are dropped (the Kit skips them too, but a short list makes
 * diagnostics readable).
 */
export function resolveFontDirectories(options = {}) {
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir();
  const env = options.env ?? process.env;
  const seen = new Set();
  const result = [];
  for (const directory of [
    FONTS_DIR,
    ...configuredFontDirectories(),
    ...systemFontDirectories(platform, home, env),
    ...officeFontDirectories(platform, home, env),
  ]) {
    if (typeof directory !== 'string' || directory.length === 0) continue;
    const key = platform === 'win32' ? directory.toLowerCase() : directory;
    if (seen.has(key)) continue;
    seen.add(key);
    if (existsSync(directory)) result.push(directory);
  }
  return result;
}

/** Diagnostics for the settings panel, logs and tests. */
export function fontStatus() {
  const files = bundledFontFiles().map((file) => file.slice(FONTS_DIR.length + 1));
  const present = new Set(files.map((name) => name.toLowerCase()));
  return {
    directory: FONTS_DIR,
    files,
    families: BUNDLED_FAMILIES.map((entry) => entry.family),
    fingerprint: fontFingerprint(),
    missing: BUNDLED_FILES.filter((name) => !present.has(name.toLowerCase())),
    directories: resolveFontDirectories(),
  };
}

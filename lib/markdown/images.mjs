/**
 * Gate 1a-3: authorized local image endpoint support for Markdown documents.
 * Only relative paths inside the document's real directory AND inside the
 * session workspace are accepted; PNG/JPEG/WebP magic + dimensions + budgets
 * are verified.  SVG, symlinks, hidden dirs, .workbench, external URLs and
 * data/file URLs are always rejected (no network fetch is ever attempted).
 */
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

import { isInside, sha256Bytes } from '../util.mjs';

export const IMAGE_LIMITS = Object.freeze({
  maxBytes: 5 * 1024 * 1024,
  maxPixels: 16_000_000,
  maxDimension: 8192,
  maxDocumentImages: 64,
  maxDocumentPixels: 40_000_000,
  ttlMs: 15 * 60 * 1000,
});

const ASSETS = new Map();

function assetIdFor(sessionId, docId, revisionSha256, objectId) {
  const digest = createHash('sha256')
    .update(`dsh-artifact-md-image\u0000${sessionId}\u0000${docId}\u0000${revisionSha256}\u0000${objectId}`)
    .digest('hex').slice(0, 32);
  return `img_${digest}`;
}

function parsePng(b) {
  if (b.length < 24 || b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47
    || b[4] !== 0x0d || b[5] !== 0x0a || b[6] !== 0x1a || b[7] !== 0x0a) return null;
  return { mime: 'image/png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

function parseJpeg(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  let i = 2;
  while (i + 4 <= b.length) {
    while (i < b.length && b[i] === 0xff) i += 1;
    if (i >= b.length) break;
    const marker = b[i];
    i += 1;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) break;
    if (i + 2 > b.length) break;
    const len = b.readUInt16BE(i);
    if (len < 2 || i + len > b.length) break;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (i + 7 > b.length) break;
      const height = b.readUInt16BE(i + 3);
      const width = b.readUInt16BE(i + 5);
      return { mime: 'image/jpeg', width, height };
    }
    i += len;
  }
  return null;
}

function parseWebp(b) {
  if (b.length < 16 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = b.toString('ascii', 12, 16);
  if (chunk === 'VP8X' && b.length >= 30) {
    const width = 1 + (b[24] | (b[25] << 8) | (b[26] << 16));
    const height = 1 + (b[27] | (b[28] << 8) | (b[29] << 16));
    return { mime: 'image/webp', width, height };
  }
  if (chunk === 'VP8 ' && b.length >= 30) {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { mime: 'image/webp', width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === 'VP8L' && b.length >= 25) {
    if (b[20] !== 0x2f) return null;
    const bits = b.readUInt32LE(21);
    return { mime: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
}

export function inspectImage(bytes) {
  const b = bytes instanceof Uint8Array ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : bytes;
  return parsePng(b) || parseJpeg(b) || parseWebp(b);
}

function decodeLocalImageRef(source) {
  if (typeof source !== 'string' || source.length === 0) return null;
  if (source.includes('\\') || source.startsWith('/') || source.startsWith('//')) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(source)) return null;
  if (source.includes('?') || source.includes('#')) return null;
  let decoded;
  try { decoded = decodeURIComponent(source); } catch { return null; }
  if (decoded.includes('\\') || decoded.includes('\u0000')) return null;
  if (decoded.startsWith('/') || /^[a-zA-Z]:/.test(decoded)) return null;
  const parts = decoded.split('/');
  const clean = [];
  for (const part of parts) {
    if (part === '' || part === '..') return null;
    if (part === '.') continue;
    if (part.startsWith('.')) return null; // hidden dir/file and .workbench
    clean.push(part);
  }
  if (clean.length === 0) return null;
  return clean;
}

/**
 * Register a document's local images into the short-lived per-process asset
 * registry and return safe placeholder/ready descriptors for the response.
 */
export async function registerMarkdownImages(document, options = {}) {
  const sessionId = options.sessionId;
  const workspaceRealPath = options.workspaceRealPath;
  const images = [];
  if (!document.writeAllowed || !workspaceRealPath) return images;
  const docDir = dirname(document.realPath);
  let docDirInside = false;
  try { docDirInside = isInside(workspaceRealPath, docDir); } catch { docDirInside = false; }
  let count = 0;
  let pixels = 0;
  for (const object of document.projection.objects || []) {
    if (object.objectKind !== 'image') continue;
    const descriptor = { objectId: object.id, at: object.at, source: object.source ?? null, status: 'placeholder' };
    images.push(descriptor);
    if (!docDirInside) { descriptor.reason = 'outside-workspace'; continue; }
    const segments = decodeLocalImageRef(object.source);
    if (!segments) { descriptor.reason = 'rejected-source'; continue; }
    let cursor = docDir;
    let safe = true;
    for (const segment of segments) {
      cursor = join(cursor, segment);
      let st;
      try { st = await lstat(cursor); } catch { safe = false; break; }
      if (st.isSymbolicLink()) { safe = false; break; }
    }
    if (!safe) { descriptor.reason = 'missing-or-symlink'; continue; }
    let st;
    try { st = await lstat(cursor); } catch { continue; }
    if (!st.isFile()) { descriptor.reason = 'not-a-file'; continue; }
    if (st.size > IMAGE_LIMITS.maxBytes) { descriptor.reason = 'image-too-large'; continue; }
    let real;
    try { real = await realpath(cursor); } catch { continue; }
    if (real !== cursor || !isInside(docDir, real) || !isInside(workspaceRealPath, real)) {
      descriptor.reason = 'outside-workspace'; continue;
    }
    let bytes;
    try { bytes = await readFile(real); } catch { continue; }
    if (bytes.length > IMAGE_LIMITS.maxBytes) { descriptor.reason = 'image-too-large'; continue; }
    const info = inspectImage(bytes);
    if (!info) { descriptor.reason = 'unsupported-image-type'; continue; }
    if (!Number.isFinite(info.width) || !Number.isFinite(info.height) || info.width <= 0 || info.height <= 0
      || info.width > IMAGE_LIMITS.maxDimension || info.height > IMAGE_LIMITS.maxDimension
      || info.width * info.height > IMAGE_LIMITS.maxPixels) {
      descriptor.reason = 'image-pixel-limit'; continue;
    }
    if (count >= IMAGE_LIMITS.maxDocumentImages) { descriptor.reason = 'document-image-count-limit'; continue; }
    if (pixels + info.width * info.height > IMAGE_LIMITS.maxDocumentPixels) { descriptor.reason = 'document-image-pixel-limit'; continue; }
    count += 1;
    pixels += info.width * info.height;
    const assetId = assetIdFor(sessionId, document.docId, document.revisionSha256, object.id);
    ASSETS.set(assetId, {
      sessionId, docId: document.docId, revisionSha256: document.revisionSha256,
      absolutePath: real, mime: info.mime, width: info.width, height: info.height,
      bytesSha256: sha256Bytes(bytes), expiresAt: Date.now() + IMAGE_LIMITS.ttlMs,
    });
    Object.assign(descriptor, {
      status: 'ready', assetId, mime: info.mime, width: info.width, height: info.height,
    });
  }
  return images;
}

export async function readMarkdownImage(sessionId, assetId) {
  if (typeof assetId !== 'string' || !/^img_[0-9a-f]{32}$/.test(assetId)) return null;
  const entry = ASSETS.get(assetId);
  if (!entry || entry.sessionId !== sessionId || entry.expiresAt < Date.now()) return null;
  let st;
  try { st = await lstat(entry.absolutePath); } catch { return null; }
  if (st.isSymbolicLink() || !st.isFile()) return null;
  const bytes = await readFile(entry.absolutePath);
  if (bytes.length > IMAGE_LIMITS.maxBytes || sha256Bytes(bytes) !== entry.bytesSha256) return null;
  const info = inspectImage(bytes);
  if (!info || info.mime !== entry.mime) return null;
  return { bytes, mime: entry.mime, width: entry.width, height: entry.height };
}

export function clearMarkdownImageRegistry() { ASSETS.clear(); }

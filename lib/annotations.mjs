import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';

import { assertNotSymlink, ensureSafeDir, errorText, log, readJsonFile, sha256File, writeJsonFile } from './util.mjs';

export const ANNOTATION_SCHEMA = 'dsh-artifact-annotation@2';
const LEGACY_SCHEMA = 'dsh-ppt-annotation@1';

export function artifactFormatForPath(artifactPath) {
  return /\.pdf$/i.test(String(artifactPath)) ? 'pdf' : 'pptx';
}
const writeQueues = new Map();

async function withAnnotationWrite(deckPath, task) {
  const previous = writeQueues.get(deckPath) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const tail = previous.catch(() => {}).then(() => gate);
  writeQueues.set(deckPath, tail);
  await previous.catch(() => {});
  try {
    return await task();
  } finally {
    release();
    if (writeQueues.get(deckPath) === tail) writeQueues.delete(deckPath);
  }
}
const MAX_BODY = 10_000;
const MAX_REPLY = 5_000;

export function annotationDir(deckPath) {
  return `${deckPath}.workbench`;
}

export function annotationFile(deckPath) {
  return join(annotationDir(deckPath), 'annotations.json');
}

function emptyFile(deckPath, sha, format) {
  return {
    schema: ANNOTATION_SCHEMA,
    format: format || artifactFormatForPath(deckPath),
    deck: { path: deckPath, sha256: sha || null, updatedAt: new Date().toISOString() },
    annotations: [],
  };
}

async function readAnnotationFileStrict(file) {
  let text;
  try {
    if (!(await assertNotSymlink(file, 'annotation sidecar'))) return null;
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`annotation sidecar is corrupt: ${file}`);
  }
}

export async function loadAnnotationFile(deckPath, sha, format) {
  const expectedFormat = format || artifactFormatForPath(deckPath);
  if (!(await assertNotSymlink(annotationDir(deckPath), 'annotation sidecar directory'))) {
    return emptyFile(deckPath, sha, expectedFormat);
  }
  const file = await readAnnotationFileStrict(annotationFile(deckPath));
  if (file === null) return emptyFile(deckPath, sha, expectedFormat);
  if (typeof file !== 'object' || !Array.isArray(file.annotations)) {
    throw Object.assign(new Error('annotation sidecar is corrupt: annotations must be an array'), {
      status: 409, code: 'annotations-unavailable',
    });
  }
  let migrated = false;
  if (file.schema === LEGACY_SCHEMA) {
    file.schema = ANNOTATION_SCHEMA;
    file.format = file.format || 'pptx';
    for (const annotation of file.annotations) {
      if (!annotation || typeof annotation !== 'object') continue;
      if (!annotation.format) annotation.format = 'pptx';
      if (!annotation.anchor || typeof annotation.anchor !== 'object') annotation.anchor = {};
      if (!annotation.anchor.kind) annotation.anchor.kind = 'pptx-shape';
    }
    migrated = true;
  }
  if (file.schema !== ANNOTATION_SCHEMA) {
    throw Object.assign(new Error(`annotation sidecar schema is not supported: ${String(file.schema)}`), {
      status: 409, code: 'annotations-unavailable',
    });
  }
  const seenIds = new Set();
  for (const annotation of file.annotations) {
    if (annotation && typeof annotation === 'object' && typeof annotation.id === 'string') {
      if (seenIds.has(annotation.id)) {
        throw Object.assign(new Error(`annotation sidecar has duplicate annotation id: ${annotation.id}`), {
          status: 409, code: 'annotations-unavailable',
        });
      }
      seenIds.add(annotation.id);
    }
  }
  if (!file.format) file.format = expectedFormat;
  if (!file.deck || typeof file.deck !== 'object') {
    file.deck = { path: deckPath, sha256: sha || null, updatedAt: new Date().toISOString() };
  }
  if (migrated) file.migrated = true;
  return file;
}

async function saveAnnotationFileUnlocked(deckPath, file) {
  file.schema = ANNOTATION_SCHEMA;
  if (!file.format) file.format = artifactFormatForPath(deckPath);
  file.deck = {
    ...(file.deck || {}),
    path: deckPath,
    updatedAt: new Date().toISOString(),
  };
  await ensureSafeDir(annotationDir(deckPath), 'annotation sidecar directory');
  await writeJsonFile(annotationFile(deckPath), file);
}

export async function saveAnnotationFile(deckPath, file) {
  return withAnnotationWrite(deckPath, () => saveAnnotationFileUnlocked(deckPath, file));
}

function shapeCenter(shape) {
  return {
    x: shape.left + shape.width / 2,
    y: shape.top + shape.height / 2,
  };
}

function distance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

function nearestShape(slide, anchor, inventory) {
  const bbox = anchor.bboxEmu;
  if (!bbox || !Number.isFinite(bbox.left)) return null;
  const ref = { x: bbox.left + bbox.width / 2, y: bbox.top + bbox.height / 2 };
  const ranked = slide.shapes
    .map((shape) => ({ shape, d: distance(shapeCenter(shape), ref) }))
    .sort((a, b) => a.d - b.d);
  if (ranked.length === 0) return null;
  const best = ranked[0];
  const second = ranked[1];
  const diag = Math.sqrt(
    (inventory.slideWidthEmu || 1) ** 2 + (inventory.slideHeightEmu || 1) ** 2,
  );
  if (best.d / diag > 0.12) return null;
  if (second && second.d < best.d * 2.2) return null;
  return best.shape;
}

function matchAcrossSlides(inventory, annotation) {
  const anchor = annotation.anchor || {};
  const scored = [];
  for (const slide of inventory.slides) {
    for (const shape of slide.shapes) {
      let score = 0;
      if (anchor.shapeName && shape.name === anchor.shapeName) score += 2;
      if (anchor.textSha1 && shape.textSha1 === anchor.textSha1) score += 3;
      if (annotation.slideTextSha1 && slide.textSha1 === annotation.slideTextSha1) score += 1;
      if (score > 0) scored.push({ slide, shape, score });
    }
  }
  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);
  if (scored.length > 1 && scored[0].score === scored[1].score) return null;
  return scored[0];
}

function shapeSummary(shape) {
  return {
    shapeId: shape.shapeId,
    name: shape.name,
    textSha1: shape.textSha1 || '',
    bboxEmu: {
      left: shape.left,
      top: shape.top,
      width: shape.width,
      height: shape.height,
    },
  };
}

function textSha1Of(shape) {
  return shape && typeof shape.textSha1 === 'string' ? shape.textSha1 : '';
}

/** 候选形状摘要（写进 annotation.reanchorCandidates，供人工确认，不进 anchor）。 */
function reanchorCandidate(slide, shape) {
  return {
    slideId: slide.slideId,
    slideIndex: slide.index,
    shapeId: shape.shapeId,
    shapeName: shape.name,
    textSha1: textSha1Of(shape),
  };
}

/**
 * 几何是否"基本原地"：归一化中心位移 > 0.15 或宽高比变化超过一倍，都算显著跳变。
 * 没有 bbox 指纹时按"不可信"处理（fail-closed），避免只凭 shapeId 认亲。
 */
function geometryShifted(anchor, shape, inventory) {
  const bbox = anchor.bboxEmu;
  const width = inventory.slideWidthEmu;
  const height = inventory.slideHeightEmu;
  if (!bbox || !Number.isFinite(bbox.left) || !Number.isFinite(bbox.top)
    || !Number.isFinite(bbox.width) || !Number.isFinite(bbox.height)) return true;
  if (!(width > 0) || !(height > 0)) return true;
  const shiftX = ((shape.left + shape.width / 2) - (bbox.left + bbox.width / 2)) / width;
  const shiftY = ((shape.top + shape.height / 2) - (bbox.top + bbox.height / 2)) / height;
  if (Math.hypot(shiftX, shiftY) > 0.15) return true;
  const oldAspect = bbox.height > 0 ? bbox.width / bbox.height : 0;
  const newAspect = shape.height > 0 ? shape.width / shape.height : 0;
  if (oldAspect > 0 && newAspect > 0) {
    const ratio = newAspect / oldAspect;
    if (ratio > 2 || ratio < 0.5) return true;
  }
  return false;
}

/**
 * shapeId 命中但 textSha1 不一致：判明是"ID 被另一个对象复用"还是"原地改字"。
 *
 * 关键纪律：只有**确认原对象仍在本页且身份一致**（同名/无名、几何基本原地、没有别的形状
 * 持有旧 textSha1）才允许继续绑定；其余情况一律返回 conflict，交给 repairAnnotations
 * 标 orphaned 并保留原始锚点指纹——绝不能静默把 anchor.textSha1 覆盖成新对象的文本。
 *
 * @returns {{slide: object, shape: object, how: string} | {conflict: {reason: string, candidates: object[]}}}
 */
function resolveTextSha1Mismatch({ slide, byId, anchor, inventory }) {
  const oldSha1 = anchor.textSha1;
  const sameSlide = slide.shapes.filter((entry) => entry !== byId && textSha1Of(entry) === oldSha1);
  if (sameSlide.length === 1) {
    return { slide, shape: sameSlide[0], how: 'text-sha1-over-reused-id' };
  }
  if (sameSlide.length > 1) {
    return {
      conflict: {
        reason: 'ambiguous-text-sha1-on-slide',
        candidates: sameSlide.slice(0, 8).map((entry) => reanchorCandidate(slide, entry)),
      },
    };
  }
  const elsewhere = [];
  for (const other of inventory.slides || []) {
    if (other === slide) continue;
    for (const entry of other.shapes || []) {
      if (textSha1Of(entry) === oldSha1) elsewhere.push({ slide: other, shape: entry });
    }
  }
  if (elsewhere.length > 0) {
    return {
      conflict: {
        reason: 'text-sha1-found-on-other-slide',
        candidates: elsewhere.slice(0, 8).map((entry) => reanchorCandidate(entry.slide, entry.shape)),
      },
    };
  }
  const byIdSha1 = textSha1Of(byId);
  if (byIdSha1 === '') {
    // 原形状的文案被清空：批注所指的内容已经不存在，保守失锚（不猜）。
    return {
      conflict: {
        reason: 'shape-text-cleared',
        candidates: [reanchorCandidate(slide, byId)],
      },
    };
  }
  const oldName = typeof anchor.shapeName === 'string' ? anchor.shapeName : '';
  const newName = typeof byId.name === 'string' ? byId.name : '';
  const nameChanged = oldName !== '' && newName !== '' && newName !== oldName;
  if (nameChanged || geometryShifted(anchor, byId, inventory)) {
    return {
      conflict: {
        reason: 'id-reused-with-strong-conflict',
        candidates: [reanchorCandidate(slide, byId)],
      },
    };
  }
  // 同页、同名（或无名）、几何原地、且没有别的形状持有旧 textSha1：判定为原地改字。
  return { slide, shape: byId, how: 'shape-id-text-updated' };
}

function normBBoxToEmu(bbox, inventory) {
  if (!bbox || !Number.isFinite(bbox.x) || !Number.isFinite(bbox.y)) return null;
  const width = Number.isFinite(bbox.w) ? bbox.w : 0;
  const height = Number.isFinite(bbox.h) ? bbox.h : 0;
  return {
    left: Math.round(clamp01(bbox.x) * inventory.slideWidthEmu),
    top: Math.round(clamp01(bbox.y) * inventory.slideHeightEmu),
    width: Math.round(Math.max(0, width) * inventory.slideWidthEmu),
    height: Math.round(Math.max(0, height) * inventory.slideHeightEmu),
  };
}

function matchAnchor(annotation, inventory, format) {
  const anchor = annotation.anchor || {};
  const slides = inventory.slides || [];
  if ((format || inventory.format) === 'pdf') {
    const page = Number.isInteger(anchor.page)
      ? anchor.page
      : Number.isInteger(annotation.slideId)
        ? annotation.slideId
        : Number.isInteger(annotation.slideIndex)
          ? annotation.slideIndex + 1
          : null;
    const pageSlide = page
      ? slides.find((entry) => entry.slideId === page) || slides[page - 1]
      : undefined;
    if (!pageSlide) return null;
    return { slide: pageSlide, shape: null, how: 'pdf-page' };
  }
  let slide =
    slides.find((entry) => entry.slideId === annotation.slideId) ||
    (Number.isInteger(annotation.slideIndex) ? slides[annotation.slideIndex] : undefined);

  const hasShapeHint =
    Number.isInteger(anchor.shapeId) ||
    (typeof anchor.shapeName === 'string' && anchor.shapeName.length > 0) ||
    (typeof anchor.textSha1 === 'string' && anchor.textSha1.length > 0);
  if (slide && !hasShapeHint && (anchor.bboxEmu || annotation.areaNorm)) {
    return { slide, shape: null, how: 'area' };
  }

  if (slide) {
    let shape = slide.shapes.find((entry) => entry.shapeId === anchor.shapeId);
    let how = 'shape-id';
    if (shape && anchor.textSha1 && textSha1Of(shape) !== anchor.textSha1) {
      // 2026-12-13 P0：shapeId 相同不代表同一个对象。原形状迁移到新 ID、旧 ID 被
      // 另一个对象复用时，直接相信 shapeId 会把批注静默绑到错误形状并覆盖原始指纹。
      return resolveTextSha1Mismatch({ slide, byId: shape, anchor, inventory });
    }
    if (!shape && anchor.shapeName) {
      const matches = slide.shapes.filter((entry) => entry.name === anchor.shapeName);
      if (matches.length === 1) {
        shape = matches[0];
        how = 'shape-name';
      }
    }
    if (!shape && anchor.textSha1) {
      const matches = slide.shapes.filter(
        (entry) => entry.textSha1 && entry.textSha1 === anchor.textSha1,
      );
      if (matches.length === 1) {
        shape = matches[0];
        how = 'text-sha1';
      }
    }
    if (!shape) {
      shape = nearestShape(slide, anchor, inventory);
      if (shape) how = 'geometry';
    }
    if (shape) return { slide, shape, how };
  }

  const across = matchAcrossSlides(inventory, annotation);
  if (across) return { slide: across.slide, shape: across.shape, how: 'cross-slide' };
  return null;
}

/**
 * Resolve one `anchor.relatedShapes[]` entry against the already matched slide.
 *
 * A multi-shape annotation carries one summary per selected shape
 * (`shapeIds` / `relatedShapes`). The primary `textSha1` check alone is not
 * enough: a related shape's old id can also be reused by an unrelated object.
 * Apply the same identity discipline as the primary anchor, and search only
 * the matched slide (related shapes were captured from that one slide).
 *
 * @returns {{shape: object, how: string} | {conflict: {reason: string, candidates: object[]}}}
 */
function resolveRelatedShape(entry, slide, inventory) {
  if (!entry || typeof entry !== 'object') {
    return { conflict: { reason: 'related-shape-unreadable', candidates: [] } };
  }
  const anchor = {
    shapeId: entry.shapeId,
    shapeName: entry.name,
    textSha1: entry.textSha1,
    bboxEmu: entry.bboxEmu,
  };
  const hasHint = Number.isInteger(anchor.shapeId)
    || (typeof anchor.shapeName === 'string' && anchor.shapeName.length > 0)
    || (typeof anchor.textSha1 === 'string' && anchor.textSha1.length > 0);
  if (!hasHint) {
    return { conflict: { reason: 'related-shape-unidentifiable', candidates: [] } };
  }
  const probe = {
    slideId: slide.slideId,
    slideIndex: slide.index,
    slideTextSha1: slide.textSha1,
    anchor,
  };
  // Only this slide: a related shape must never silently migrate to another page.
  const local = { ...inventory, slides: [slide] };
  const matched = matchAnchor(probe, local, inventory.format || 'pptx');
  if (!matched) {
    return { conflict: { reason: 'related-shape-not-found', candidates: [] } };
  }
  if (matched.conflict) {
    return {
      conflict: {
        reason: `related-${matched.conflict.reason}`,
        candidates: matched.conflict.candidates,
      },
    };
  }
  if (!matched.shape) {
    return { conflict: { reason: 'related-shape-not-found', candidates: [] } };
  }
  return { shape: matched.shape, how: matched.how };
}

function anchorFrom(slide, shape, pointNorm) {
  return {
    shapeId: shape.shapeId,
    shapeName: shape.name,
    textSha1: shape.textSha1 || '',
    bboxEmu: {
      left: shape.left,
      top: shape.top,
      width: shape.width,
      height: shape.height,
    },
    rotation: shape.rotation || 0,
    pointNorm:
      pointNorm && Number.isFinite(pointNorm.x) && Number.isFinite(pointNorm.y)
        ? { x: clamp01(pointNorm.x), y: clamp01(pointNorm.y) }
        : { x: 0.5, y: 0.5 },
    groupPath: Array.isArray(shape.groupPath) ? shape.groupPath : [],
  };
}

function clamp01(value) {
  return Math.min(1, Math.max(0, Number(value)));
}

/**
 * 身份冲突：不自动绑定，标 orphaned 并保留原始锚点指纹（textSha1/shapeName/bboxEmu 都不许改）。
 * 候选写进 `annotation.reanchorCandidates`，供 UI/人工重新锚定。
 */
function holdForReanchor(annotation, conflict, previous, deckSha, report) {
  annotation.reanchorCandidates = conflict.candidates;
  if (annotation.status === 'orphaned') return annotation;
  annotation.status = 'orphaned';
  annotation.orphanedAt = new Date().toISOString();
  annotation.history = appendHistory(annotation.history, {
    at: annotation.orphanedAt,
    type: 'orphaned',
    reason: conflict.reason,
    deckSha,
    candidates: conflict.candidates.map((candidate) => ({
      slideId: candidate.slideId,
      shapeId: candidate.shapeId,
    })),
  });
  report.orphaned += 1;
  report.items.push({
    id: annotation.id,
    from: previous,
    to: { status: 'orphaned', reason: conflict.reason },
    how: null,
    candidates: conflict.candidates,
  });
  return annotation;
}

/**
 * Repair annotation anchors against the current inventory.
 * Returns new annotation array plus a report; never drops annotations.
 */
export function repairAnnotations(annotations, inventory, deckSha, format) {
  const deckFormat = format || inventory.format || 'pptx';
  const report = { repaired: 0, orphaned: 0, repairFormat: deckFormat, items: [] };
  const repaired = annotations.map((annotation) => {
    if (!annotation || typeof annotation !== 'object') return annotation;
    const previous = {
      slideId: annotation.slideId,
      slideIndex: annotation.slideIndex,
      status: annotation.status,
      shapeId: annotation.anchor && annotation.anchor.shapeId,
    };
    if (!annotation.format) annotation.format = deckFormat;
    if (deckFormat === 'pdf' && annotation.anchor && !annotation.anchor.kind) {
      annotation.anchor.kind = 'pdf-page';
    }
    const matched = matchAnchor(annotation, inventory, deckFormat);
    if (matched && matched.conflict) {
      return holdForReanchor(annotation, matched.conflict, previous, deckSha, report);
    }
    if (!matched) {
      if (annotation.status !== 'orphaned') {
        annotation.status = 'orphaned';
        annotation.orphanedAt = new Date().toISOString();
        annotation.history = appendHistory(annotation.history, {
          at: annotation.orphanedAt,
          type: 'orphaned',
          deckSha,
        });
        report.orphaned += 1;
        report.items.push({ id: annotation.id, from: previous, to: { status: 'orphaned' }, how: null });
      }
      return annotation;
    }
    const previousRelated = annotation.anchor && Array.isArray(annotation.anchor.relatedShapes)
      ? annotation.anchor.relatedShapes
      : [];
    // Validate every related shape BEFORE mutating the anchor. A conflict
    // orphans the whole annotation and leaves its original fingerprints intact.
    let resolvedRelated = null;
    if (matched.shape && previousRelated.length > 0) {
      resolvedRelated = [];
      for (const entry of previousRelated) {
        const related = resolveRelatedShape(entry, matched.slide, inventory);
        if (related.conflict) {
          return holdForReanchor(annotation, related.conflict, previous, deckSha, report);
        }
        resolvedRelated.push(shapeSummary(related.shape));
      }
    }
    const matchedShapeId = matched.shape ? matched.shape.shapeId : null;
    const previousShapeId = annotation.anchor ? annotation.anchor.shapeId : null;
    const relatedChanged = resolvedRelated !== null
      && JSON.stringify(resolvedRelated) !== JSON.stringify(previousRelated);
    const changed =
      annotation.slideId !== matched.slide.slideId ||
      annotation.slideIndex !== matched.slide.index ||
      previousShapeId !== matchedShapeId ||
      relatedChanged ||
      annotation.status === 'orphaned';
    annotation.slideId = matched.slide.slideId;
    annotation.slideIndex = matched.slide.index;
    annotation.slideTextSha1 = matched.slide.textSha1;
    if (matched.shape) {
      annotation.anchor = {
        ...(annotation.anchor || {}),
        ...anchorFrom(matched.slide, matched.shape, annotation.anchor && annotation.anchor.pointNorm),
      };
      if (resolvedRelated !== null) {
        annotation.anchor.relatedShapes = resolvedRelated;
        annotation.anchor.shapeIds = resolvedRelated
          .filter((entry) => Number.isInteger(entry.shapeId))
          .map((entry) => entry.shapeId);
      }
    } else if (annotation.anchor && annotation.anchor.bboxEmu) {
      // Area annotation: only the slide needs to remain valid.
      annotation.anchor = { ...annotation.anchor };
    }
    if (annotation.status === 'orphaned') {
      annotation.status = 'open';
      delete annotation.orphanedAt;
    }
    delete annotation.reanchorCandidates;
    if (changed) {
      annotation.history = appendHistory(annotation.history, {
        at: new Date().toISOString(),
        type: 'repaired',
        how: matched.how,
        deckSha,
        from: previous,
      });
      report.repaired += 1;
      report.items.push({
        id: annotation.id,
        from: previous,
        to: {
          slideId: matched.slide.slideId,
          slideIndex: matched.slide.index,
          shapeId: matchedShapeId,
        },
        how: matched.how,
      });
    }
    return annotation;
  });
  return { annotations: repaired, report };
}

function appendHistory(history, entry) {
  const list = Array.isArray(history) ? history.slice(-19) : [];
  list.push(entry);
  return list;
}

export function sortAnnotations(annotations) {
  return annotations
    .slice()
    .sort((a, b) => {
      const slideA = Number.isInteger(a.slideIndex) ? a.slideIndex : 1e9;
      const slideB = Number.isInteger(b.slideIndex) ? b.slideIndex : 1e9;
      if (slideA !== slideB) return slideA - slideB;
      return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    });
}

export async function readAnnotations(deckPath, sha, inventory, options = {}) {
  const writeAllowed = options.writeAllowed !== false;
  const read = async () => {
    const format = inventory.format || artifactFormatForPath(deckPath);
    const file = await loadAnnotationFile(deckPath, sha, format);
    let repair = { repaired: 0, orphaned: 0, repairFormat: format, items: [] };
    const needsRepair = file.deck.sha256 !== sha && file.annotations.length > 0;
    if (needsRepair) {
      const result = repairAnnotations(file.annotations, inventory, sha, format);
      file.annotations = result.annotations;
      repair = result.report;
    }
    if (writeAllowed && (needsRepair || file.deck.sha256 !== sha || file.migrated)) {
      file.deck.sha256 = sha;
      file.format = format;
      delete file.migrated;
      await saveAnnotationFileUnlocked(deckPath, file);
      if (needsRepair) {
        await log(
          `annotations repaired sha=${sha.slice(0, 12)} repaired=${repair.repaired} orphaned=${repair.orphaned}`,
        );
      }
    }
    return {
      deckSha: sha,
      annotations: sortAnnotations(file.annotations),
      repair,
    };
  };
  if (!writeAllowed) return read();
  try {
    return await withAnnotationWrite(deckPath, read);
  } catch (error) {
    if (/annotation sidecar is corrupt/i.test(String(error && error.message))) throw error;
    if (error && error.code === 'annotations-unavailable') throw error;
    // Repair is a side channel; a persistence race should not hide the data.
    await log(`annotations repair failed (non-fatal): ${errorText(error)}`);
    return read();
  }
}

function assertBody(value, max) {
  if (typeof value !== 'string') throw new Error('body must be a string');
  const trimmed = value.trim();
  if (trimmed.length === 0) throw new Error('body must not be empty');
  if (trimmed.length > max) throw new Error(`body must be at most ${max} characters`);
  return trimmed;
}

export function makeAnnotation({ inventory, payload, author, sha }) {
  const slideIndex = Number.isInteger(payload.slideIndex) ? payload.slideIndex : null;
  if (slideIndex === null || slideIndex < 0 || slideIndex >= inventory.slides.length) {
    throw new Error('slideIndex is out of range');
  }
  const slide = inventory.slides[slideIndex];
  const shapeIds = Array.isArray(payload.shapeIds)
    ? payload.shapeIds.filter((value) => Number.isInteger(value))
    : Number.isInteger(payload.shapeId)
      ? [payload.shapeId]
      : [];
  const shapes = shapeIds
    .map((shapeId) => slide.shapes.find((entry) => entry.shapeId === shapeId))
    .filter(Boolean);
  const primary = shapes.length > 0 ? shapes[shapes.length - 1] : null;
  const areaBBox =
    !primary && payload.bboxNorm ? normBBoxToEmu(payload.bboxNorm, inventory) : null;
  const point = payload.pointNorm && Number.isFinite(payload.pointNorm.x) && Number.isFinite(payload.pointNorm.y)
    ? { x: clamp01(payload.pointNorm.x), y: clamp01(payload.pointNorm.y) }
    : primary
      ? {
          x: (primary.left + primary.width / 2) / (inventory.slideWidthEmu || 1),
          y: (primary.top + primary.height / 2) / (inventory.slideHeightEmu || 1),
        }
      : { x: 0.5, y: 0.5 };
  const anchor = primary
    ? {
        ...anchorFrom(slide, primary, point),
        shapeIds: shapes.map((shape) => shape.shapeId),
        relatedShapes: shapes.map(shapeSummary),
      }
    : {
        shapeId: null,
        shapeName: null,
        textSha1: '',
        bboxEmu: areaBBox,
        rotation: 0,
        pointNorm: point,
        groupPath: [],
        shapeIds: [],
        relatedShapes: [],
        areaNorm: payload.bboxNorm || null,
      };
  const format = inventory.format || payload.format || 'pptx';
  if (format === 'pdf') {
    anchor.kind = 'pdf-page';
    anchor.page = slide.index + 1;
    anchor.rectNorm = payload.bboxNorm || null;
    anchor.pointNorm = point;
    anchor.textQuote = typeof payload.textQuote === 'string' ? payload.textQuote.slice(0, 500) : '';
  } else {
    anchor.kind = 'pptx-shape';
  }
  const annotation = {
    id: randomUUID(),
    format,
    slideId: slide.slideId,
    slideIndex: slide.index,
    slideTextSha1: slide.textSha1,
    anchor,
    body: assertBody(payload.body, MAX_BODY),
    author: normalizeAuthor(author),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'open',
    resolvedAt: null,
    replies: [],
    history: [{ at: new Date().toISOString(), type: 'created', deckSha: sha }],
  };
  return annotation;
}

export function normalizeAuthor(author) {
  if (author && typeof author === 'object' && typeof author.name === 'string' && author.name.trim()) {
    return {
      id: typeof author.id === 'string' && author.id ? author.id : 'local',
      name: author.name.trim().slice(0, 120),
    };
  }
  return { id: 'local', name: '我' };
}

export function applyAnnotationOp(file, op, payload, context) {
  const { inventory, author, sha } = context;
  const annotations = file.annotations;
  const id = typeof payload.id === 'string' ? payload.id : '';
  const index = annotations.findIndex((entry) => entry && entry.id === id);

  if (op === 'create') {
    const annotation = makeAnnotation({ inventory, payload, author, sha });
    annotations.push(annotation);
    return { file, changed: annotation };
  }

  if (op === 'delete') {
    if (index < 0) throw new Error('annotation not found');
    const [removed] = annotations.splice(index, 1);
    return { file, changed: removed };
  }

  if (index < 0) throw new Error('annotation not found');
  const annotation = annotations[index];

  if (op === 'update') {
    annotation.body = assertBody(payload.body, MAX_BODY);
    annotation.updatedAt = new Date().toISOString();
    return { file, changed: annotation };
  }
  if (op === 'resolve' || op === 'reopen') {
    annotation.status = op === 'resolve' ? 'resolved' : 'open';
    annotation.resolvedAt = op === 'resolve' ? new Date().toISOString() : null;
    annotation.updatedAt = new Date().toISOString();
    return { file, changed: annotation };
  }
  if (op === 'reply') {
    annotation.replies = Array.isArray(annotation.replies) ? annotation.replies : [];
    annotation.replies.push({
      id: randomUUID(),
      body: assertBody(payload.body, MAX_REPLY),
      author: normalizeAuthor(author),
      createdAt: new Date().toISOString(),
    });
    annotation.updatedAt = new Date().toISOString();
    return { file, changed: annotation };
  }
  throw new Error(`unknown annotation op: ${op}`);
}

export async function mutateAnnotations(deckPath, sha, inventory, payload, author, options = {}) {
  return withAnnotationWrite(deckPath, async () => {
    const op = typeof payload.op === 'string' ? payload.op : 'create';
    if (options.requireSeenVersion && (op === 'create' || op === 'update')) {
      const baseSha = typeof payload.baseSha === 'string' ? payload.baseSha : '';
      const error = new Error('文件已改版，请刷新后重新标注');
      error.status = 409;
      error.code = 'stale';
      if (!/^[0-9a-f]{64}$/i.test(baseSha)) {
        error.status = 400; error.code = 'seen-version-required';
        throw error;
      }
      const actual = (await sha256File(deckPath)).sha;
      if (actual !== sha || baseSha.toLowerCase() !== actual.toLowerCase()) { error.currentSha = actual; throw error; }
    }
    const format = inventory.format || artifactFormatForPath(deckPath);
    const file = await loadAnnotationFile(deckPath, sha, format);
    let repair = { repaired: 0, orphaned: 0, repairFormat: format, items: [] };
    if (file.deck.sha256 !== sha && file.annotations.length > 0) {
      const result = repairAnnotations(file.annotations, inventory, sha, format);
      file.annotations = result.annotations;
      repair = result.report;
    }
    applyAnnotationOp(file, op, payload, { inventory, author, sha });
    file.deck.sha256 = sha;
    file.format = format;
    await saveAnnotationFileUnlocked(deckPath, file);
    return {
      deckSha: sha,
      annotations: sortAnnotations(file.annotations),
      repair,
    };
  });
}

/**
 * P4 drawio cell annotations.
 *
 * The drawio editor is the source of truth for geometry, so these annotations
 * anchor to the stable mxCell id instead of a rendered page coordinate. They
 * deliberately skip page repair: a drag moves the cell but keeps its id.
 */
const DRAWIO_FORMAT = 'drawio';

export function makeDrawioAnnotation({ payload, author, sha }) {
  const ids = Array.isArray(payload.cellIds)
    ? payload.cellIds.map((value) => (typeof value === 'string' ? value.trim() : '')).filter(Boolean)
    : typeof payload.cellId === 'string' && payload.cellId.trim()
      ? [payload.cellId.trim()]
      : [];
  const uniqueIds = [...new Set(ids)].slice(0, 50);
  const labels = Array.isArray(payload.cellLabels)
    ? payload.cellLabels.map((value) => (typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : '')).filter(Boolean)
    : [];
  if (uniqueIds.length === 0 && payload.scope !== 'diagram') {
    throw new Error('cellId/cellIds are required for a drawio annotation (or scope=diagram)');
  }
  for (const id of uniqueIds) if (id.length > 200) throw new Error('cellId is too long');
  const page = Number.isInteger(payload.pageIndex) && payload.pageIndex >= 0 ? payload.pageIndex : 0;
  const groupLabel = labels.slice(0, 10).join('、').slice(0, 300);
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    format: DRAWIO_FORMAT,
    slideId: page + 1,
    slideIndex: page,
    slideTextSha1: '',
    anchor: {
      kind: uniqueIds.length === 0 ? 'drawio-diagram' : 'drawio-cell',
      cellId: uniqueIds[0] || null,
      cellIds: uniqueIds,
      cellLabel: groupLabel || (uniqueIds.length === 0 ? '整图' : ''),
      cellLabels: labels.slice(0, 50),
      page: page + 1,
    },
    body: assertBody(payload.body, MAX_BODY),
    author: normalizeAuthor(author),
    createdAt: now,
    updatedAt: now,
    status: 'open',
    resolvedAt: null,
    replies: [],
    history: [{ at: now, type: 'created', deckSha: sha }],
  };
}

export async function readDrawioAnnotations(deckPath, sha, options = {}) {
  const read = async () => {
    const file = await loadAnnotationFile(deckPath, sha, DRAWIO_FORMAT);
    file.format = DRAWIO_FORMAT;
    if (options.writeAllowed !== false && file.deck.sha256 !== sha) {
      file.deck.sha256 = sha;
      await saveAnnotationFileUnlocked(deckPath, file);
    }
    return {
      deckSha: sha,
      annotations: sortAnnotations(file.annotations),
      repair: { repaired: 0, orphaned: 0, repairFormat: DRAWIO_FORMAT, items: [] },
    };
  };
  if (options.writeAllowed === false) return read();
  return withAnnotationWrite(deckPath, read);
}

export async function mutateDrawioAnnotations(deckPath, sha, payload, author) {
  return withAnnotationWrite(deckPath, async () => {
    const file = await loadAnnotationFile(deckPath, sha, DRAWIO_FORMAT);
    file.format = DRAWIO_FORMAT;
    const op = typeof payload.op === 'string' ? payload.op : 'create';
    if (op === 'create') {
      file.annotations.push(makeDrawioAnnotation({ payload, author, sha }));
    } else {
      applyAnnotationOp(file, op, payload, {
        inventory: { format: DRAWIO_FORMAT, slides: [] },
        author,
        sha,
      });
    }
    file.deck.sha256 = sha;
    await saveAnnotationFileUnlocked(deckPath, file);
    return {
      deckSha: sha,
      annotations: sortAnnotations(file.annotations),
      repair: { repaired: 0, orphaned: 0, repairFormat: DRAWIO_FORMAT, items: [] },
    };
  });
}

/**
 * P4.3 H5 page annotations.
 *
 * The original HTML stays interactive; comments anchor to a DOM selector and a
 * document-normalised point so they survive scrolling/resizing. These never
 * participate in the page-image repair path.
 */
const HTML_FORMAT = 'html';

function htmlAnnotationSeenSha(annotation) {
  const explicit = annotation && annotation.seenDeckSha;
  if (typeof explicit === 'string' && /^[0-9a-f]{64}$/i.test(explicit)) return explicit.toLowerCase();
  const history = annotation && Array.isArray(annotation.history) ? annotation.history : [];
  const created = history.find((entry) => entry && entry.type === 'created'
    && typeof entry.deckSha === 'string' && /^[0-9a-f]{64}$/i.test(entry.deckSha));
  if (created) return created.deckSha.toLowerCase();
  return null;
}

function partitionHtmlAnnotations(annotations, sha) {
  const current = [];
  const history = [];
  for (const annotation of sortAnnotations(annotations)) {
    const seenSha256 = htmlAnnotationSeenSha(annotation);
    const viewState = seenSha256 === String(sha || '').toLowerCase() ? 'current'
      : seenSha256 ? 'old' : 'unknown';
    const decorated = { ...annotation, viewState, seenSha256 };
    (viewState === 'current' ? current : history).push(decorated);
  }
  return { annotations: current, annotationsHistory: history };
}

function htmlVersionConflict(sha, message) {
  const error = new Error(message || '文档已改版，请刷新后重试');
  error.status = 409;
  error.code = 'stale';
  error.currentSha = sha;
  return error;
}

export function makeHtmlAnnotation({ payload, author, sha }) {
  const selector = typeof payload.selector === 'string' ? payload.selector.slice(0, 1000) : '';
  const textQuote = typeof payload.textQuote === 'string' ? payload.textQuote.slice(0, 500) : '';
  const tag = typeof payload.tag === 'string' ? payload.tag.slice(0, 80) : '';
  const xNorm = Number.isFinite(payload.xNorm) ? clamp01(payload.xNorm) : 0.5;
  const yNorm = Number.isFinite(payload.yNorm) ? clamp01(payload.yNorm) : 0.5;
  const scrollY = Number.isFinite(payload.scrollY) ? Math.max(0, payload.scrollY) : 0;
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    format: HTML_FORMAT,
    slideId: 1,
    slideIndex: 0,
    slideTextSha1: '',
    anchor: {
      kind: 'html-dom',
      selector,
      textQuote,
      tag,
      xNorm,
      yNorm,
      scrollY,
      page: 1,
      scope: selector ? 'element' : 'page',
    },
    body: assertBody(payload.body, MAX_BODY),
    author: normalizeAuthor(author),
    createdAt: now,
    updatedAt: now,
    status: 'open',
    resolvedAt: null,
    replies: [],
    seenDeckSha: String(sha || '').toLowerCase(),
    history: [{ at: now, type: 'created', deckSha: sha }],
  };
}

export async function readHtmlAnnotations(deckPath, sha, options = {}) {
  const read = async () => {
    const file = await loadAnnotationFile(deckPath, sha, HTML_FORMAT);
    file.format = HTML_FORMAT;
    return {
      deckSha: sha,
      ...partitionHtmlAnnotations(file.annotations, sha),
      repair: { repaired: 0, orphaned: 0, repairFormat: HTML_FORMAT, items: [] },
    };
  };
  if (options.writeAllowed === false) return read();
  return withAnnotationWrite(deckPath, read);
}

export async function mutateHtmlAnnotations(deckPath, sha, payload, author) {
  return withAnnotationWrite(deckPath, async () => {
    const current = await sha256File(deckPath);
    if (!current || current.sha !== sha) throw htmlVersionConflict(current && current.sha);
    const file = await loadAnnotationFile(deckPath, sha, HTML_FORMAT);
    file.format = HTML_FORMAT;
    const baseSha = payload && typeof payload.baseSha === 'string' ? payload.baseSha : '';
    if (!/^[0-9a-f]{64}$/i.test(baseSha)) {
      const error = new Error('baseSha is required: refresh the H5 preview before saving');
      error.status = 400;
      error.code = 'seen-version-required';
      throw error;
    }
    if (baseSha.toLowerCase() !== String(sha).toLowerCase()) {
      throw htmlVersionConflict(sha);
    }
    const op = typeof payload.op === 'string' ? payload.op : 'create';
    if (op === 'create') {
      file.annotations.push(makeHtmlAnnotation({ payload, author, sha }));
    } else {
      const target = file.annotations.find((entry) => entry && entry.id === payload.id);
      if (target && htmlAnnotationSeenSha(target) !== String(sha).toLowerCase()) {
        throw htmlVersionConflict(sha, '这条 H5 批注属于另一版本，不会带入当前版本；请刷新后重新点选');
      }
      applyAnnotationOp(file, op, payload, {
        inventory: { format: HTML_FORMAT, slides: [] },
        author,
        sha,
      });
    }
    file.deck.sha256 = sha;
    await saveAnnotationFileUnlocked(deckPath, file);
    return {
      deckSha: sha,
      ...partitionHtmlAnnotations(file.annotations, sha),
      repair: { repaired: 0, orphaned: 0, repairFormat: HTML_FORMAT, items: [] },
    };
  });
}

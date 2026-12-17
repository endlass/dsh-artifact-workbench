/**
 * Feedback target collection. Each format validates its own native anchor;
 * the shared preview never guesses a page, block, shape or text range.
 */
const HEX64 = /^[0-9a-f]{64}$/i;

export function createdDeckSha(annotation) {
  const history = annotation && Array.isArray(annotation.history) ? annotation.history : [];
  const created = history.find((entry) => entry && entry.type === 'created' && typeof entry.deckSha === 'string' && HEX64.test(entry.deckSha));
  return created ? created.deckSha.toLowerCase() : null;
}

function sameSha(a, b) { return String(a || '').toLowerCase() === String(b || '').toLowerCase(); }

function validateShapeEntry(entry, slide) {
  if (!entry || typeof entry !== 'object' || !Number.isInteger(entry.shapeId)) return false;
  const shape = (slide.shapes || []).find((item) => item && item.shapeId === entry.shapeId);
  if (!shape) return false;
  if (typeof entry.textSha1 === 'string' && entry.textSha1 !== (shape.textSha1 || '')) return false;
  if (entry.bboxEmu && Number.isFinite(entry.bboxEmu.left)) {
    // The identity check is text/id based. Geometry is only compared when both
    // sides carry it so an unchanged anchor is accepted after a re-layout that
    // repair has already recorded.
    if (entry.name && shape.name && entry.name !== shape.name) return false;
  }
  return true;
}

/** Returns a verified PPTX target description, or null when the anchor is unproven. */
export function validatePptxTarget(annotation, slides) {
  if (!annotation || annotation.format !== 'pptx' || annotation.status !== 'open') return null;
  if (!Number.isInteger(annotation.slideIndex) || !Array.isArray(slides)) return null;
  const slide = slides[annotation.slideIndex];
  if (!slide) return null;
  if (annotation.slideId !== undefined && annotation.slideId !== null && slide.slideId !== undefined && slide.slideId !== annotation.slideId) return null;
  const anchor = annotation.anchor || {};
  const hasShape = Number.isInteger(anchor.shapeId);
  if (!hasShape && !anchor.bboxEmu && !anchor.pointNorm && !anchor.areaNorm && !anchor.shapeIds) return null;
  if (hasShape) {
    if (!validateShapeEntry({ shapeId: anchor.shapeId, textSha1: anchor.textSha1 || '', name: anchor.shapeName || '' }, slide)) return null;
    const related = Array.isArray(anchor.relatedShapes) ? anchor.relatedShapes : [];
    for (const entry of related) {
      if (!validateShapeEntry(entry, slide)) return null;
      if (entry.shapeId === anchor.shapeId) continue;
    }
    if (Array.isArray(anchor.shapeIds)) {
      for (const shapeId of anchor.shapeIds) if (!Number.isInteger(shapeId) || !(slide.shapes || []).some((shape) => shape.shapeId === shapeId)) return null;
    }
  }
  const shape = hasShape ? (slide.shapes || []).find((item) => item.shapeId === anchor.shapeId) : null;
  const excerpt = String(shape && shape.textPreview ? shape.textPreview : (anchor.textQuote || '')).slice(0, 280);
  const page = annotation.slideIndex + 1;
  return {
    id: annotation.id,
    annotationId: annotation.id,
    page,
    slideIndex: annotation.slideIndex,
    locationLabel: hasShape ? '第 ' + page + ' 页 · 形状「' + String(shape.name || '未命名') + '」' : '第 ' + page + ' 页 · 框选区域',
    excerpt,
    body: String(annotation.body || ''),
  };
}

export function collectPptxTargets({ annotations, slides, deckSha, fileLabel }) {
  const targets = [];
  const skipped = [];
  const label = String(fileLabel || 'presentation.pptx').replace(/\\/g, '/').split('/').pop();
  for (const annotation of (Array.isArray(annotations) ? annotations : [])) {
    if (!annotation || annotation.format !== 'pptx' || annotation.status !== 'open') continue;
    const created = createdDeckSha(annotation);
    const target = validatePptxTarget(annotation, slides);
    if (!target) { skipped.push({ annotationId: annotation.id, reason: 'anchor-unverified' }); continue; }
    if (!created) { skipped.push({ annotationId: annotation.id, reason: 'source-unknown' }); continue; }
    targets.push({
      ...target,
      fileLabel: label,
      viewState: sameSha(created, deckSha) ? 'current' : 'old',
      selectable: true,
      checkedByDefault: false,
      actions: ['quote'],
    });
  }
  return { targets, skipped };
}

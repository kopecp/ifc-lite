/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useViewerStore } from '@/store';
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import { findPdfDocument, retainPdfDocument, releasePdfDocument } from '@/lib/appearance/pdf/documents';
import { pdfLandmarkFraction } from '@/lib/appearance/pdf/calibration';
import type { PdfTextSpan } from '@/lib/appearance/pdf/text-types';
import { annotationFrame } from '@/lib/appearance/create-annotation';
import type { PlanText } from './plan-text';
import type { DetectedWall } from './detect-walls';

export interface WallLabelEvidence { wallIndex: number; text: string; thicknessMetres: number }
type Point = readonly [number, number];
type World = readonly [number, number, number];
const MAX_LABELS = 500, MAX_WALLS = 200;

/** Require a wall/thickness prefix AND an explicit unit. Bare dimensions,
 * dimension chains, room sizes and arbitrary nearby numbers are not evidence. */
function thickness(text: string): number | undefined {
  const clean = text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  const match = /^(?:gr(?:ubo(?:ść|sc))?\.?|(?:ściana|sciana)(?:\s+gr(?:ubo(?:ść|sc))?\.?)?)\s*[:=]?\s*(\d{1,3}(?:[.,]\d{1,3})?)\s*(mm|cm|m)\s*$/iu.exec(clean);
  if (!match) return;
  const value = Number(match[1].replace(',', '.')) * ({ mm: 0.001, cm: 0.01, m: 1 }[match[2].toLowerCase()] ?? 0);
  return value >= 0.01 && value <= 20 ? value : undefined;
}

/** Join only consecutive, closely adjacent runs on the same baseline. This
 * covers labels split across PDF text operators without joining columns. */
function join(a: PdfTextSpan, b: PdfTextSpan): PdfTextSpan | undefined {
  if (a.breakAfter || a.text.length + b.text.length > 160) return;
  const dx = a.end[0] - a.start[0], dy = a.end[1] - a.start[1], length = Math.hypot(dx, dy);
  const bx = b.end[0] - b.start[0], by = b.end[1] - b.start[1], bl = Math.hypot(bx, by);
  if (!length || !bl || a.height / b.height < 0.5 || a.height / b.height > 2) return;
  if ((dx * bx + dy * by) / (length * bl) < 0.9995) return;
  const x = b.start[0] - a.end[0], y = b.start[1] - a.end[1], h = Math.min(a.height, b.height);
  const gap = (x * dx + y * dy) / length;
  if (Math.abs(x * dy - y * dx) / length > h * 0.2 || gap < -h * 0.15 || gap > h * 1.5) return;
  const separator = gap > h * 0.15 && !/\s$/u.test(a.text) && !/^\s/u.test(b.text) ? ' ' : '';
  return { text: a.text + separator + b.text, start: a.start, end: b.end, height: Math.max(a.height, b.height), breakAfter: b.breakAfter };
}
function distance(point: World, a: World, b: World): number {
  const v = b.map((value, i) => value - a[i]), w = point.map((value, i) => value - a[i]);
  const squared = v.reduce((sum, value) => sum + value * value, 0);
  const t = squared > 0 ? Math.max(0, Math.min(1, w.reduce((sum, value, i) => sum + value * v[i], 0) / squared)) : 0;
  return Math.hypot(...point.map((value, i) => value - a[i] - t * v[i]));
}

const inside = (point: Point) => point.every(value => Number.isFinite(value) && value >= 0 && value <= 1);

/** Bare dimensions are visible but never choose a wall or change its size. */
export function associatePlanText(reference: RegisteredAppearanceReference, walls: readonly DetectedWall[],
  labels: readonly PlanText[], maxDistanceMetres = 0.5): PlanText[] {
  if (!Number.isFinite(maxDistanceMetres) || maxDistanceMetres <= 0 || maxDistanceMetres > 10) throw new Error('Label search distance must be between 0 and 10 metres.');
  if (walls.length > MAX_WALLS) throw new Error(`Label evidence supports at most ${MAX_WALLS} walls.`);
  annotationFrame(reference); // validates the saved non-degenerate affine quad
  const [origin, right, , bottom] = reference.cornersIfcWorld;
  const world = (point: Point): World => [0, 1, 2].map(axis => origin[axis]
    + point[0] * (right[axis] - origin[axis]) + point[1] * (bottom[axis] - origin[axis])) as [number, number, number];
  const axes = walls.map(wall => {
    if (!inside(wall.a) || !inside(wall.b)) throw new Error('Wall label matching needs normalized drawing coordinates.');
    return [world(wall.a), world(wall.b)] as const;
  });
  let count = 0;
  return labels.map(({ text, start, end, source, height }) => {
    const row = { text, start, end, source, height };
    const thicknessMetres = thickness(text);
    if (thicknessMetres === undefined) return row;
    if (++count > MAX_LABELS) throw new Error('This page has too many thickness labels to review safely.');
    const point = world([(start[0] + end[0]) / 2, (start[1] + end[1]) / 2]);
    const nearest = axes.map(([a, b], wallIndex) => ({ wallIndex, distance: distance(point, a, b) }))
      .sort((a, b) => a.distance - b.distance);
    const ambiguous = !nearest[0] || nearest[0].distance > maxDistanceMetres
      || (nearest[1] && nearest[1].distance - nearest[0].distance < 0.02);
    return { ...row, thicknessMetres, wallIndex: ambiguous ? undefined : nearest[0].wallIndex };
  });
}

export async function embeddedPlanText(reference: RegisteredAppearanceReference, signal?: AbortSignal): Promise<PlanText[]> {
  signal?.throwIfAborted();
  if (!reference.pdf) return [];
  const pdf = reference.pdf, found = findPdfDocument(pdf.documentSha256);
  if (!found) throw new Error('Reopen the original PDF to read its embedded labels.');
  const check = () => {
    signal?.throwIfAborted();
    if (useViewerStore.getState().appearanceReferences.get(reference.id) !== reference
      || findPdfDocument(pdf.documentSha256)?.document !== found.document) throw new Error('The drawing or original PDF changed. Read the labels again.');
  };
  check();
  const owner = `wall-labels:${crypto.randomUUID()}`;
  if (!retainPdfDocument(pdf.documentSha256, owner)) throw new Error('The original PDF is no longer available.');
  try {
    const textPage = await found.document.text(pdf.recipe.page.pageNumber, { signal });
    check();
    const expected = pdf.recipe.page, actual = textPage.page;
    if (actual.pageNumber !== expected.pageNumber || actual.userUnit !== expected.userUnit || actual.intrinsicRotation !== expected.intrinsicRotation
      || actual.viewBox.some((value, i) => value !== expected.viewBox[i])) throw new Error('The original PDF page no longer matches the registered drawing.');
    const labels: PlanText[] = [], seen = new Set<string>();
    let group: PdfTextSpan | undefined, groupSize = 0;
    const [a, b] = pdf.recipe.pixelToPdf;
    const consider = (span: PdfTextSpan) => {
      if (!span.text.trim()) return;
      const start = pdfLandmarkFraction(pdf.recipe, span.start), end = pdfLandmarkFraction(pdf.recipe, span.end);
      if (!inside(start) || !inside(end)) return; // do not associate cropped-off labels
      const middle: Point = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
      const key = `${span.text}:${middle[0]}:${middle[1]}`;
      if (seen.has(key)) return;
      seen.add(key);
      if (labels.length >= 5000) throw new Error('More than 5000 labels on the page. Crop the drawing before reading text.');
      labels.push({ text: span.text.trim(), start, end, height: span.height / Math.hypot(a, b) / pdf.recipe.pixelHeight, source: 'pdf' });
    };
    for (const span of textPage.spans) {
      signal?.throwIfAborted();
      consider(span);
      const combined = group && groupSize < 8 ? join(group, span) : undefined;
      group = combined ?? span;
      groupSize = combined ? groupSize + 1 : 1;
      if (combined && thickness(combined.text) !== undefined) consider(combined);
    }
    check();
    return labels;
  } finally { releasePdfDocument(pdf.documentSha256, owner); }
}

export async function wallLabelEvidence(reference: RegisteredAppearanceReference, walls: readonly DetectedWall[],
  { signal, maxDistanceMetres }: { signal?: AbortSignal; maxDistanceMetres?: number } = {},
): Promise<readonly WallLabelEvidence[]> {
  const labels = await embeddedPlanText(reference, signal);
  return associatePlanText(reference, walls, labels, maxDistanceMetres).flatMap(({ text, wallIndex, thicknessMetres }) =>
    wallIndex === undefined || thicknessMetres === undefined ? [] : [{ text, wallIndex, thicknessMetres }]);
}

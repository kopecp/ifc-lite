/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { PreparedPdfVectorPage } from '@/lib/appearance/pdf/vector-types';
import type { DetectedWall, DetectionInput } from './detect-walls';
import type { Point, SheetSize } from './review-geometry';

type Criteria = Pick<DetectionInput, 'minLength' | 'minThickness' | 'maxThickness'>;
type Path = PreparedPdfVectorPage['paths'][number];
export interface VectorInput extends SheetSize, Criteria {
  paths: Path[];
  width: number;
  height: number;
  limit: number;
}
interface Edge {
  a: Point;
  b: Point;
  dx: number;
  dy: number;
  length: number;
  offset: number;
  path: number;
}
const MAX_EDGES = 50_000, MAX_COMMANDS = 2_000_000, MAX_PAIRS = 1_000_000, MAX_MATCHES = 50_000;
const normal = (e: Edge, [x, y]: Point) => e.dx * y - e.dy * x;
const along = (e: Edge, [x, y]: Point) => e.dx * x + e.dy * y;

export function drawingKind({ fidelity, pageClipPdf }: Pick<PreparedPdfVectorPage, 'fidelity' | 'pageClipPdf'>) {
  if (fidelity.rasterOnly || !fidelity.convertiblePaths) return 'raster';
  // A small raster stamp or logo on a CAD sheet does not warrant a scan pass.
  const [x, y, right, top] = pageClipPdf;
  const image = fidelity.summary.some(item => {
    if (item.kind !== 'image' || !item.visibleCount) return false;
    if (!item.bboxPdf) return true;
    const [a, b, c, d] = item.bboxPdf;
    return Math.max(0, Math.min(right, c) - Math.max(x, a)) * Math.max(0, Math.min(top, d) - Math.max(y, b))
      >= 0.1 * (right - x) * (top - y);
  });
  return image ? 'mixed' : 'vector';
}

/** Clip straight segments to the registered page including its crop. */
function clip(a: Point, b: Point, size: SheetSize): [Point, Point] | undefined {
  let lo = 0, hi = 1;
  for (const axis of [0, 1]) {
    const delta = b[axis] - a[axis], max = axis ? size.heightMetres : size.widthMetres;
    if (!delta) {
      if (a[axis] < 0 || a[axis] > max) return;
      continue;
    }
    const start = -a[axis] / delta, end = (max - a[axis]) / delta;
    lo = Math.max(lo, Math.min(start, end));
    hi = Math.min(hi, Math.max(start, end));
  }
  if (!(lo < hi)) return;
  const at = (u: number): Point => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  return [at(lo), at(hi)];
}

/** Input is the viewer's Rust-prepared PDF graphics state, including all
 * form transforms, calibration, visibility and supported paint operations.
 * Work in real metres, top left origin. Only convert to sheet pixels at exit. */
export function detectVectorWalls(input: VectorInput) {
  const groups = new Map<number, Edge[]>(), candidates: DetectedWall[] = [];
  let edges = 0, commands = 0, checks = 0, truncated = false;
  const accepts = (t: number) => t + 1e-6 >= input.minThickness && t <= input.maxThickness + 1e-6;
  for (const path of input.paths) {
    const { state, paint, commands: ops } = path;
    commands += ops.length;
    if (commands > MAX_COMMANDS || edges >= MAX_EDGES) { truncated = true; break; }
    const stroke = /stroke/i.test(paint) && state.strokeRgb.some(c => c < 0.9) && !state.dashLengths.length;
    const fill = /fill/i.test(paint) && state.fillRgb.some(c => c < 0.98);
    if (!stroke && !fill) continue;
    const [xx, xy, yx, yy, tx, ty] = state.modelMetresFromPath;
    const point = (i: number): Point => [xx * ops[i] + yx * ops[i + 1] + tx,
      input.heightMetres - (xy * ops[i] + yy * ops[i + 1] + ty)];
    const emit = (start: Point, end: Point) => {
      const pair = clip(start, end, input);
      if (!pair) return;
      let [a, b] = pair;
      if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) [a, b] = [b, a];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!(length >= input.minLength && length > 0)) return;
      edges++;
      const dx = (b[0] - a[0]) / length, dy = (b[1] - a[1]) / length;
      // Project the transformed stroke pen onto the segment normal. This also
      // handles non-uniform transforms and oblique lines.
      const thickness = state.lineWidth * Math.hypot(dy * xx + dx * xy, dy * yx + dx * yy);
      if (stroke && accepts(thickness)) {
        candidates.push({ a, b, thickness, score: 1 });
        return;
      }
      if (!fill && thickness > input.maxThickness) return;
      const key = (Math.round(Math.atan2(dy, dx) * 1800 / Math.PI) + 1800) % 1800;
      const angle = key * Math.PI / 1800;
      const group = groups.get(key) ?? [];
      group.push({ a, b, length, dx, dy, path: path.operatorOrdinal,
        offset: a[1] * Math.cos(angle) - a[0] * Math.sin(angle) });
      groups.set(key, group);
    };
    let start: Point | undefined, previous: Point | undefined;
    const close = () => { if (start && previous) emit(previous, start); previous = start; };
    for (let i = 0; i < ops.length;) {
      if (edges >= MAX_EDGES) { truncated = true; break; }
      const op = ops[i++];
      if (op === 0) {
        if (fill) close();
        start = previous = point(i); i += 2;
      } else if (op === 1) {
        const next = point(i); i += 2;
        if (previous) emit(previous, next);
        previous = next;
      } else if (op === 4) close();
      else if (op === 2 || op === 3) {
        // Skip curves (door swings etc.), never turn a curve into its chord.
        i += op === 2 ? 6 : 4;
        previous = point(i - 2);
      } else { truncated = true; break; }
    }
    if (fill || /close/i.test(paint)) close();
  }
  const span = Math.hypot(input.widthMetres, input.heightMetres);
  outer: for (const group of groups.values()) {
    group.sort((a, b) => a.offset - b.offset);
    for (let i = 0; i < group.length; i++) {
      const p = group[i];
      for (let j = i + 1; j < group.length; j++) {
        if (++checks > MAX_PAIRS || candidates.length >= MAX_MATCHES) { truncated = true; break outer; }
        const q = group[j];
        if (q.offset - p.offset > input.maxThickness + span * 0.002) break;
        const delta = normal(p, q.a) - normal(p, p.a), thickness = Math.abs(delta);
        if (!accepts(thickness) || Math.abs(normal(p, q.a) - normal(p, q.b)) > 0.01) continue;
        const origin = along(p, p.a), first = along(p, q.a) - origin, last = along(p, q.b) - origin;
        const lo = Math.max(0, Math.min(first, last)), hi = Math.min(p.length, Math.max(first, last));
        const overlap = hi - lo;
        if (overlap < Math.max(input.minLength, 2 * thickness, 0.6 * Math.min(p.length, q.length))) continue;
        const at = (d: number): Point => [p.a[0] + d * p.dx - p.dy * delta / 2, p.a[1] + d * p.dy + p.dx * delta / 2];
        const score = (p.path === q.path ? 0.7 : 0.5) + 0.25 * overlap / Math.max(p.length, q.length);
        candidates.push({ a: at(lo), b: at(hi), thickness, score });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score ||
    Math.hypot(b.a[0]-b.b[0], b.a[1]-b.b[1]) - Math.hypot(a.a[0]-a.b[0], a.a[1]-a.b[1]));
  const walls: DetectedWall[] = [];
  let comparisons = 0;
  for (const w of candidates) {
    if ((comparisons += walls.length) > MAX_PAIRS) { truncated = true; break; }
    const length = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    const dx = (w.b[0] - w.a[0]) / length, dy = (w.b[1] - w.a[1]) / length;
    if (walls.some(other => {
      const offset = (v: Point) => dx * (v[1] - w.a[1]) - dy * (v[0] - w.a[0]);
      const distance = (v: Point) => dx * (v[0] - w.a[0]) + dy * (v[1] - w.a[1]);
      if (Math.abs(offset(other.a) - offset(other.b)) > 0.015 ||
        Math.abs(offset(other.a)) > (w.thickness + other.thickness) / 2 + 0.005) return false;
      const a = distance(other.a), b = distance(other.b);
      return Math.min(length, Math.max(a, b)) - Math.max(0, Math.min(a, b)) > 0.6 * Math.min(length, Math.abs(b - a));
    })) continue;
    if (walls.length >= input.limit) { truncated = true; break; }
    walls.push(w);
  }
  const pixels = ([x, y]: Point): Point => [x * input.width / input.widthMetres, y * input.height / input.heightMetres];
  return { walls: walls.map(w => ({ ...w, a: pixels(w.a), b: pixels(w.b) })), truncated };
}

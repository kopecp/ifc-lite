/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { wallLength, type Point, type Proposal, type SheetSize, type WallLayer } from './review-geometry';

export type EditorWall = Proposal & { id: string };
export type Tool = 'select' | 'draw' | 'measure' | 'split' | 'pan';
export const MAX_REVIEW_WALLS = 200;
export const identify = (wall: Proposal): EditorWall => ({ ...wall, id: wall.id ?? crypto.randomUUID() });
export const metric = (p: Point, size: SheetSize): Point => [p[0] * size.widthMetres, p[1] * size.heightMetres];
const normalized = (p: Point, size: SheetSize): Point => [p[0] / size.widthMetres, p[1] / size.heightMetres];
export const distance = (a: Point, b: Point, size: SheetSize) => Math.hypot((a[0] - b[0]) * size.widthMetres, (a[1] - b[1]) * size.heightMetres);
export function project(p: Point, a: Point, b: Point, size: SheetSize): Point {
  const [x, y] = metric(p, size), [ax, ay] = metric(a, size), [bx, by] = metric(b, size);
  const square = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = square ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / square)) : 0;
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
}
/** Endpoint and axis snaps use physical distances; optional orthogonal lock is
 * relative to the first point, independent of raster aspect ratio. */
export function snapPoint(p: Point, walls: readonly Proposal[], size: SheetSize, tolerance: number, anchor?: Point): Point {
  let point: Point = [Math.max(0, Math.min(1, p[0])), Math.max(0, Math.min(1, p[1]))];
  if (anchor) point = Math.abs((point[0] - anchor[0]) * size.widthMetres) >= Math.abs((point[1] - anchor[1]) * size.heightMetres)
    ? [point[0], anchor[1]] : [anchor[0], point[1]];
  const candidates = walls.flatMap(w => [w.a, w.b, project(point, w.a, w.b, size)]);
  // Under an orthogonal lock accept only snaps that retain the locked line.
  const nearest = candidates.filter(q => !anchor || (point[1] === anchor[1] ? Math.abs(q[1] - anchor[1]) < 1e-8 : Math.abs(q[0] - anchor[0]) < 1e-8))
    .map(q => ({ q, d: distance(point, q, size) })).sort((a, b) => a.d - b.d)[0];
  if (nearest && nearest.d <= tolerance) return nearest.q;
  return [Math.min(1, Math.max(0, Math.round(point[0] * size.widthMetres * 100) / (size.widthMetres * 100))),
    Math.min(1, Math.max(0, Math.round(point[1] * size.heightMetres * 100) / (size.heightMetres * 100)))];
}
export function splitWall(wall: EditorWall, point: Point, size: SheetSize): readonly EditorWall[] {
  const at = project(point, wall.a, wall.b, size);
  if (distance(at, wall.a, size) < 0.05 || distance(at, wall.b, size) < 0.05) throw new Error('Split at least 5 cm from either endpoint.');
  return [{ ...wall, b: at }, { ...wall, id: crypto.randomUUID(), a: at }];
}
/** Merge only geometrically compatible segments. Face mode treats the two
 * selected axes as the outside faces, so their separation is the new width. */
export function mergeWalls(walls: readonly EditorWall[], size: SheetSize, faces: boolean, tolerance: number): EditorWall {
  if (walls.length < 2 || (faces && walls.length !== 2)) throw new Error(faces ? 'Select exactly two parallel faces.' : 'Select at least two collinear segments.');
  const base = walls[0], origin = metric(base.a, size), end = metric(base.b, size), length = wallLength(base, size);
  if (length < 0.05) throw new Error('Cannot merge a zero-length wall.');
  const u: Point = [(end[0] - origin[0]) / length, (end[1] - origin[1]) / length];
  const frame = (p: Point): Point => { const m = metric(p, size), x = m[0] - origin[0], y = m[1] - origin[1]; return [x * u[0] + y * u[1], -x * u[1] + y * u[0]]; };
  const intervals = walls.map(wall => {
    const a = frame(wall.a), b = frame(wall.b);
    if (Math.abs(a[1] - b[1]) > Math.max(0.005, wallLength(wall, size) * 0.002)) throw new Error('The selected axes are not parallel.');
    if (!faces && Math.max(Math.abs(a[1]), Math.abs(b[1])) > 0.01) throw new Error('Select collinear axes, or use Merge faces.');
    return { min: Math.min(a[0], b[0]), max: Math.max(a[0], b[0]), offset: (a[1] + b[1]) / 2 };
  }).sort((a, b) => a.min - b.min);
  let max = intervals[0].max;
  for (const interval of intervals.slice(1)) {
    if (interval.min > max + tolerance) throw new Error('The gap exceeds the merge tolerance.');
    max = Math.max(max, interval.max);
  }
  const offset = faces ? intervals.reduce((sum, i) => sum + i.offset, 0) / 2 : 0;
  const thickness = faces ? Math.abs(intervals[0].offset - intervals[1].offset) : base.thickness;
  if (thickness < 0.01 || thickness > 20) throw new Error('The merged thickness must be between 1 cm and 20 m.');
  if (faces && (Math.abs(intervals[0].min - intervals[1].min) > tolerance || Math.abs(intervals[0].max - intervals[1].max) > tolerance))
    throw new Error('Parallel faces must have matching ends within the merge tolerance. Split longer walls first.');
  const point = (along: number) => normalized([origin[0] + along * u[0] - offset * u[1], origin[1] + along * u[1] + offset * u[0]], size);
  return { ...base, a: point(intervals[0].min), b: point(max), thickness, layers: undefined };
}

/** Preserve explicit materials. Face merging reconciles the combined layer
 * stack with the measured face separation, retaining each material's ratio.
 * Collinear segments describe the same section, so reuse its first named stack. */
export function mergeLayerComposition(walls: readonly EditorWall[], thickness: number, faces: boolean): readonly WallLayer[] {
  let layers = faces ? walls.flatMap((wall, index) => wall.layers ?? [{ name: `Layer ${index + 1}`, thickness: wall.thickness }])
    : [...(walls.find(wall => wall.layers?.length)?.layers ?? [])];
  if (!layers.length) layers = [{ name: 'Layer 1', thickness: thickness / 2 }, { name: 'Layer 2', thickness: thickness / 2 }];
  else if (layers.length === 1) layers = [{ ...layers[0], thickness: layers[0].thickness / 2 }, { name: 'Layer 2', thickness: layers[0].thickness / 2 }];
  if (layers.length > 20) throw new Error('Merge supports at most 20 material layers. Simplify the source layer stacks first.');
  const sum = layers.reduce((total, layer) => total + layer.thickness, 0);
  return layers.map(layer => ({ ...layer, thickness: layer.thickness * thickness / sum }));
}

export interface EditorState { walls: readonly EditorWall[]; selected: readonly string[] }
export interface EditorHistory { present: EditorState; past: readonly EditorState[]; future: readonly EditorState[] }
export type EditorAction = { type: 'edit'; next: EditorState } | { type: 'select'; ids: readonly string[] } | { type: 'undo' | 'redo' };
export function editorReducer(state: EditorHistory, action: EditorAction): EditorHistory {
  if (action.type === 'select') return { ...state, present: { ...state.present, selected: action.ids } };
  if (action.type === 'undo') {
    const last = state.past.at(-1);
    return last ? { present: last, past: state.past.slice(0, -1), future: [state.present, ...state.future] } : state;
  }
  if (action.type === 'redo') {
    const next = state.future[0];
    return next ? { present: next, past: [...state.past, state.present], future: state.future.slice(1) } : state;
  }
  if (!('next' in action)) return state;
  if (action.next.walls.length > MAX_REVIEW_WALLS) throw new Error(`The editor supports at most ${MAX_REVIEW_WALLS} walls.`);
  return { present: action.next, past: [...state.past.slice(-99), state.present], future: [] };
}

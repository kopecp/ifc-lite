/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { DetectedWall } from './detect-walls';

export interface SheetSize { widthMetres: number; heightMetres: number }
export interface WallLayer { name: string; thickness: number; conductivity?: number }
export interface Proposal extends DetectedWall { include: boolean; id?: string; layers?: readonly WallLayer[] }
export type Point = readonly [number, number];
export type Handle = 'a' | 'b' | 'axis';

export const centimetres = (metres: number) => Math.round(metres * 100);
const snap = (value: number, limit: number) =>
  Math.min(limit, Math.max(0, centimetres(value) / 100));

export function wallLength(wall: DetectedWall, size: SheetSize): number {
  return Math.hypot((wall.a[0] - wall.b[0]) * size.widthMetres, (wall.a[1] - wall.b[1]) * size.heightMetres);
}

/** Quantize in the drawing frame, preserving shared corners even on a rotated level. */
export function proposalsFromPixels(walls: readonly DetectedWall[], pixels: { width: number; height: number }, size: SheetSize): Proposal[] {
  const convert = ([x, y]: Point): Point => [
    snap(x / pixels.width * size.widthMetres, size.widthMetres) / size.widthMetres,
    snap(y / pixels.height * size.heightMetres, size.heightMetres) / size.heightMetres,
  ];
  const seen = new Set<string>();
  const proposals: Proposal[] = [];
  for (const wall of walls) {
    const a = convert(wall.a), b = convert(wall.b);
    const key = [a.join(','), b.join(',')].sort().join(':');
    if (seen.has(key)) continue;
    seen.add(key);
    proposals.push({ a, b, score: wall.score, include: true, thickness: centimetres(wall.thickness) / 100 });
  }
  return proposals;
}

/** Coordinates are relative to the image, prior to model placement. */
export function adjustWall(wall: Proposal, handle: Handle, delta: Point, size: SheetSize): Proposal {
  const { widthMetres: w, heightMetres: h } = size;
  const { a, b } = wall;
  if (handle === 'axis') {
    // Limit the translation once, so hitting the edge never shortens a wall.
    const dx = Math.min(1 - Math.max(a[0], b[0]), Math.max(-Math.min(a[0], b[0]), centimetres(delta[0] * w) / (100 * w)));
    const dy = Math.min(1 - Math.max(a[1], b[1]), Math.max(-Math.min(a[1], b[1]), centimetres(delta[1] * h) / (100 * h)));
    return { ...wall, a: [a[0] + dx, a[1] + dy], b: [b[0] + dx, b[1] + dy] };
  }
  const p = wall[handle];
  const next: Point = a[1] === b[1]
    ? [snap((p[0] + delta[0]) * w, w) / w, p[1]]
    : a[0] === b[0] ? [p[0], snap((p[1] + delta[1]) * h, h) / h]
      : [snap((p[0] + delta[0]) * w, w) / w, snap((p[1] + delta[1]) * h, h) / h];
  const edited = { ...wall, [handle]: next };
  return wallLength(edited, size) >= 0.05 ? edited : wall;
}

/** Four corners of the proposed wall footprint in source raster pixels. */
export function outline(wall: DetectedWall, pixels: { width: number; height: number }, size: SheetSize): string {
  return outlinePoints(wall, size).map(p => [p[0] * pixels.width, p[1] * pixels.height].join(',')).join(' ');
}

/** Normalized corners, usable on the calibrated main Plan without a second canvas. */
export function outlinePoints(wall: DetectedWall, size: SheetSize): readonly Point[] {
  const length = wallLength(wall, size);
  const x = (wall.b[1] - wall.a[1]) * size.heightMetres * wall.thickness / (2 * length * size.widthMetres);
  const y = (wall.a[0] - wall.b[0]) * size.widthMetres * wall.thickness / (2 * length * size.heightMetres);
  const offset = (p: Point, sign: number): Point => [p[0] + sign * x, p[1] + sign * y];
  return [offset(wall.a, 1), offset(wall.b, 1), offset(wall.b, -1), offset(wall.a, -1)];
}

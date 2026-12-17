/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { GridAxisSegment } from '@ifc-lite/create';
import type { Vec2 } from '@/lib/snap/types';

type PlanGridAxis = Omit<GridAxisSegment, 'a' | 'b'> & { readonly a: Vec2; readonly b: Vec2 };

/** Fixed screen-space pick reach, independent of plan zoom. */
const GRID_PICK_PX = 7;
export const gridLabelRadius = (tag: string): number => Math.max(12, tag.length * 3 + 4);

/** Pick the IfcGrid owner, including its label bubbles, rather than an IfcGridAxis. */
export function pickDesignGrid(axes: readonly PlanGridAxis[], point: Vec2, metresPerPixel: number): number | null {
  let best: { id: number; distance: number } | null = null;
  for (const axis of axes) {
    const dx = axis.b[0] - axis.a[0], dy = axis.b[1] - axis.a[1];
    const length2 = dx * dx + dy * dy;
    if (!length2) continue;
    const u = Math.max(0, Math.min(1, ((point[0] - axis.a[0]) * dx + (point[1] - axis.a[1]) * dy) / length2));
    const distance = Math.hypot(point[0] - axis.a[0] - u * dx, point[1] - axis.a[1] - u * dy);
    const bubble = [axis.a, axis.b].some(p => Math.hypot(point[0] - p[0], point[1] - p[1]) <= gridLabelRadius(axis.AxisTag) * metresPerPixel);
    if ((bubble || distance <= GRID_PICK_PX * metresPerPixel) && (!best || distance < best.distance)) best = { id: axis.gridId, distance };
  }
  return best?.id ?? null;
}

export function designGridCentre(axes: readonly PlanGridAxis[]): Vec2 | null {
  if (!axes.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const axis of axes) for (const [x, y] of [axis.a, axis.b]) {
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  return [(minX + maxX) / 2, (minY + maxY) / 2];
}

export interface GridBayDimension {
  key: string;
  gridId: number;
  fromAxisId: number;
  toAxisId: number;
  family: GridAxisSegment['family'];
  fromTag: string;
  toTag: string;
  a: Vec2;
  b: Vec2;
  outward: Vec2;
  metres: number;
}

/** Perpendicular bay distances for parallel straight axes, including rotated grids. */
export function designGridDimensions(axes: readonly PlanGridAxis[]): GridBayDimension[] {
  const groups = new Map<string, PlanGridAxis[]>();
  for (const axis of axes) {
    const key = `${axis.gridId}:${axis.family}`;
    const group = groups.get(key) ?? [];
    group.push(axis); groups.set(key, group);
  }
  const dimensions: GridBayDimension[] = [];
  for (const [key, group] of groups) {
    if (group.length < 2) continue;
    const first = group[0], dx = first.b[0] - first.a[0], dy = first.b[1] - first.a[1];
    const length = Math.hypot(dx, dy);
    if (length < 1e-8) continue;
    const u: Vec2 = [dx / length, dy / length], n: Vec2 = [u[1], -u[0]];
    const dot = (p: Vec2, v: Vec2) => p[0] * v[0] + p[1] * v[1];
    if (group.some(axis => {
      const ax = axis.b[0] - axis.a[0], ay = axis.b[1] - axis.a[1], size = Math.hypot(ax, ay);
      return size < 1e-8 || Math.abs(ax * u[1] - ay * u[0]) > size * 1e-6;
    })) continue;
    let start = Infinity;
    for (const axis of group) start = Math.min(start, dot(axis.a, u), dot(axis.b, u));
    const sorted = group.map(axis => ({ axis, offset: dot(axis.a, n) })).sort((a, b) => a.offset - b.offset);
    const at = (offset: number): Vec2 => [u[0] * start + n[0] * offset, u[1] * start + n[1] * offset];
    for (let i = 1; i < sorted.length; i++) {
      const a = sorted[i - 1], b = sorted[i], metres = b.offset - a.offset;
      if (metres < 1e-8) continue;
      dimensions.push({ key: `${key}:${a.axis.axisId}:${b.axis.axisId}`, gridId: first.gridId,
        fromAxisId: a.axis.axisId, toAxisId: b.axis.axisId, family: first.family,
        fromTag: a.axis.AxisTag, toTag: b.axis.AxisTag, a: at(a.offset), b: at(b.offset),
        outward: [-u[0], -u[1]], metres });
    }
  }
  return dimensions;
}

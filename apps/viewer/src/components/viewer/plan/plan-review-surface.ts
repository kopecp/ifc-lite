/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { sX, sY, type Fit } from '@/lib/rooms/plate-geometry';
import { screenToLocal } from './plan-fit';
import type { Point } from '@/lib/sustainability/review-geometry';

export interface ReviewProjection {
  toScreen: (point: Point) => Point;
  fromScreen: (point: Point) => Point;
  metresPerPixel: number;
}
export interface PlanReviewSurface {
  svg: SVGSVGElement | null;
  size: { width: number; height: number };
  projection: (referenceId: string) => ReviewProjection | null;
  panBy: (dx: number, dy: number) => void;
  refit: () => void;
}

/** The same calibrated affine quad and metre Fit used by the Plan underlay. */
export function reviewProjection(corners: readonly { x: number; y: number }[], fit: Fit): ReviewProjection | null {
  if (corners.length !== 4) return null;
  const [a, b, , d] = corners, ux = b.x - a.x, uy = b.y - a.y, vx = d.x - a.x, vy = d.y - a.y;
  const determinant = ux * vy - uy * vx;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12 || !(fit.scale > 0)) return null;
  return {
    toScreen: ([u, v]) => [sX(fit, a.x + ux * u + vx * v), sY(fit, a.y + uy * u + vy * v)],
    fromScreen: ([x, y]) => {
      const local = screenToLocal(fit, x, y), px = local[0] - a.x, py = local[1] - a.y;
      return [(px * vy - py * vx) / determinant, (ux * py - uy * px) / determinant];
    },
    metresPerPixel: 1 / fit.scale,
  };
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import type { Workplane } from '@/lib/commands/modeling/types';
import { fromRenderTranslation } from '@/lib/model-placement/translation';
import type { Vec2 } from '@/lib/snap/types';
import { reviewProjection } from './plan-review-surface';
import type { SheetTransform } from '@/lib/sustainability/sheet-workspace';

export type { SheetTransform } from '@/lib/sustainability/sheet-workspace';
export interface PlanReference {
  record: RegisteredAppearanceReference;
  corners: readonly { x: number; y: number }[];
}

/** Last painted visible page wins; geometry/axis picking runs before this. */
export function pickPlanReference(references: readonly PlanReference[], point: Vec2): string | null {
  for (let index = references.length - 1; index >= 0; index--) {
    const item = references[index], uv = referenceUV(item.corners, point);
    if (uv && uv.every(n => n >= 0 && n <= 1)) return item.record.id;
  }
  return null;
}

export function referenceUV(corners: PlanReference['corners'], point: Vec2): Vec2 | null {
  // Identity screen Fit flips Y, so pass the same flipped point through its inverse.
  const projection = reviewProjection(corners, { scale: 1, offX: 0, offY: 0 });
  return projection?.fromScreen([point[0], -point[1]]) ?? null;
}

/** A Plan drag is a vector: renderer rebases cancel, while the storey's
 * orientation and federation placement remain part of the workplane frame. */
export function planDeltaIfc(plane: Workplane, from: Vec2, to: Vec2): Vec2 {
  const a = plane.localToRender([from[0], from[1], 0]), b = plane.localToRender([to[0], to[1], 0]);
  const delta = fromRenderTranslation({ x: b[0] - a[0], y: b[1] - a[1], z: b[2] - a[2] });
  return [delta[0], delta[1]];
}

/** Interaction-only rigid preview; the owner still computes and validates the
 * calibrated recipe and commits it. Rotation is around landmark A in IFC metres. */
export function transformReference(record: RegisteredAppearanceReference, base: SheetTransform, next: SheetTransform): RegisteredAppearanceReference {
  const anchor = record.calibration?.worldAnchor;
  if (!anchor) return record;
  const angle = (next.rotation - base.rotation) * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
  const dx = next.x - base.x, dy = next.y - base.y;
  const point = ([x, y, z]: readonly number[]): [number, number, number] => [
    anchor[0] + c * (x - anchor[0]) - s * (y - anchor[1]) + dx,
    anchor[1] + s * (x - anchor[0]) + c * (y - anchor[1]) + dy, z,
  ];
  const direction = record.calibration!.worldDirection;
  return { ...record, cornersIfcWorld: [point(record.cornersIfcWorld[0]), point(record.cornersIfcWorld[1]), point(record.cornersIfcWorld[2]), point(record.cornersIfcWorld[3])],
    calibration: { ...record.calibration!, worldAnchor: point(anchor),
      worldDirection: [c * direction[0] - s * direction[1], s * direction[0] + c * direction[1], direction[2]] } };
}

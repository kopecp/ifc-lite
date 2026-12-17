/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import { rasterLandmarkAt, rasterLandmarkFraction, type RasterCalibration, type RasterCalibrationFrame } from '@/lib/appearance/raster-calibration';
import type { SheetUV } from './sheet-workspace';

/** Only to make an uncalibrated raster pickable. This recipe is never saved. */
export function provisionalPage(frame: RasterCalibrationFrame): RasterCalibration {
  return { sourcePoints: [rasterLandmarkAt(frame, [0, 0]), rasterLandmarkAt(frame, [1, 0])], distanceMetres: 10 };
}

export function pixelsPerMetre(frame: RasterCalibrationFrame, value: RasterCalibration) {
  const [a, b] = value.sourcePoints.map(point => rasterLandmarkFraction(frame, point));
  return Math.hypot((b[0] - a[0]) * frame.rasterSize[0], (b[1] - a[1]) * frame.rasterSize[1]) / value.distanceMetres;
}

/** Changing landmarks on an existing drawing must not translate or rotate
 * the sheet. Use its already oriented edges, including any page crop/rotation.
 * Choosing a new length is then exactly a uniform scale about the first pick. */
export function measureSheet(record: RegisteredAppearanceReference, frame: RasterCalibrationFrame, a: SheetUV, b: SheetUV) {
  const [origin, right, , bottom] = record.cornersIfcWorld;
  const u = [right[0] - origin[0], right[1] - origin[1]];
  const v = [bottom[0] - origin[0], bottom[1] - origin[1]];
  const delta = (i: number) => u[i] * (b[0] - a[0]) + v[i] * (b[1] - a[1]);
  const anchor = (i: number) => origin[i] + u[i] * a[0] + v[i] * a[1];
  const distance = Math.hypot(delta(0), delta(1));
  if (!Number.isFinite(distance) || distance < 1e-8) return null;
  const sourcePoints: RasterCalibration['sourcePoints'] = [rasterLandmarkAt(frame, a), rasterLandmarkAt(frame, b)];
  return {
    sourcePoints,
    distance,
    settings: { offsetU: anchor(0), offsetV: anchor(1), rotationDegrees: Math.atan2(delta(1), delta(0)) * 180 / Math.PI },
  };
}

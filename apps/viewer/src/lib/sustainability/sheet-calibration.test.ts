/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imageCalibrationFrame, type RasterCalibrationFrame } from '@/lib/appearance/raster-calibration';
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import { measureSheet, pixelsPerMetre, provisionalPage } from './sheet-calibration';

const page: RegisteredAppearanceReference = {
  id: 'sheet', assetId: '0'.repeat(64), sourceId: 'drawing', frameKey: 'project', opacity: 1, locked: false, visible: true,
  cornersIfcWorld: [[10, 20, 3], [10, 32, 3], [18, 32, 3], [18, 20, 3]],
};

test('picking a different baseline on a rotated, cropped PDF leaves A fixed and measures the full paper scale', () => {
  const frame: RasterCalibrationFrame = { rasterToSource: [0, 0.5, 0.5, 0, 100, -40], rasterSize: [600, 400] };
  const diagonal = measureSheet(page, frame, [0.25, 0.5], [0.75, 0.25]);
  assert.ok(diagonal);
  assert.deepEqual(diagonal.sourcePoints, [[200, 35], [150, 185]]);
  assert.equal(diagonal.settings.offsetU, 14);
  assert.equal(diagonal.settings.offsetV, 23);
  assert.equal(diagonal.settings.rotationDegrees, Math.atan2(6, -2) * 180 / Math.PI);
  assert.equal(diagonal.distance, Math.hypot(2, 6));
  const baseline = { sourcePoints: diagonal.sourcePoints, distanceMetres: diagonal.distance };
  assert.ok(Math.abs(pixelsPerMetre(frame, baseline) - 50) < 1e-8);
  assert.ok(Math.abs(pixelsPerMetre(frame, { ...baseline, distanceMetres: 2 * diagonal.distance }) - 25) < 1e-8);
});

test('the first measurement uses the full preview raster and rejects repeated clicks', () => {
  const frame = imageCalibrationFrame(1200, 800);
  const placeholder = provisionalPage(frame);
  assert.deepEqual(placeholder.sourcePoints, [[0, 0], [1200, 0]]);
  assert.equal(measureSheet(page, frame, [0.5, 0.5], [0.5, 0.5]), null);
  const vertical = measureSheet(page, frame, [0.5, 0.25], [0.5, 0.75]);
  assert.deepEqual(vertical?.sourcePoints, [[600, 200], [600, 600]]);
  assert.equal(vertical?.distance, 4);
  assert.equal(vertical?.settings.rotationDegrees, 0);
});

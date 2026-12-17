/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { calibrateAppearancePlane } from './plane-calibration.js';
import { imageCalibrationFrame, rasterLandmarkAt, rasterLandmarkFraction, referenceRasterCalibration,
  type RasterCalibration } from './raster-calibration.js';

const image = imageCalibrationFrame(200, 120);
const measured: RasterCalibration = {
  sourcePoints: [rasterLandmarkAt(image, [.25, .75]), rasterLandmarkAt(image, [.75, .75])],
  distanceMetres: 10,
};

test('new image placement preserves both raw clicks and the left-to-right orientation of the sheet', () => {
  const recipe = referenceRasterCalibration(200, 120, measured);
  assert.deepEqual(measured.sourcePoints, [[50, 90], [150, 90]], 'source API keeps top-left pixel coordinates');
  assert.deepEqual(rasterLandmarkFraction(recipe, recipe.sourcePoints[0]), [.25, .75]);
  assert.deepEqual(rasterLandmarkFraction(recipe, recipe.sourcePoints[1]), [.75, .75]);
  assert.deepEqual(rasterLandmarkAt(recipe, [0, 0]), [0, 120]);
  assert.deepEqual(rasterLandmarkAt(recipe, [1, 1]), [200, 0]);
  const frame: typeof image = { rasterToSource: [0, .5, .5, 0, 10, 20], rasterSize: [200, 120] };
  assert.deepEqual(referenceRasterCalibration(200, 120, measured, frame),
    { ...frame, ...measured }, 'PDF coordinates already include orientation');
});

test('native solver puts the image top above the bottom and leaves old registrations unchanged', async context => {
  const artifact = new URL('../../../../../packages/wasm/pkg/ifc-lite_bg.wasm', import.meta.url);
  try { await access(artifact); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    context.skip('Run pnpm build:wasm for the actual plane calibration contract'); return;
  }
  const { default: init } = await import('@ifc-lite/wasm');
  await init({ module_or_path: await readFile(artifact) });
  const run = (calibration: RasterCalibration, frozen?: typeof image, vertical = false) => calibrateAppearancePlane({
    ...referenceRasterCalibration(200, 120, calibration, frozen),
    worldAnchor: [3, 4, 5], worldDirection: vertical ? [0, 1, 0] : [1, 0, 0], planeNormal: [0, 0, 1],
  });
  const corners = [[-2, 13, 5], [18, 13, 5], [18, 1, 5], [-2, 1, 5]];
  assert.deepEqual((await run(measured)).rasterCorners, corners);
  assert.deepEqual((await run({ sourcePoints: [[50, 90], [50, 30]], distanceMetres: 6 }, undefined, true)).rasterCorners, corners);
  const saved = referenceRasterCalibration(200, 120, measured);
  assert.deepEqual((await run(saved, saved)).rasterCorners, corners, 're-editing cannot flip twice');
  assert.deepEqual((await run(measured, image)).rasterCorners, [[-2, -5, 5], [18, -5, 5], [18, 7, 5], [-2, 7, 5]]);
});

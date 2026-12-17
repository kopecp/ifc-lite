/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import assert from 'node:assert/strict';
import { it } from 'node:test';

it('wall review uses the calibrated rotated quad and the same Plan pan and zoom inverse', async () => {
  const { reviewProjection } = await import('./plan-review-surface');
  const corners = [{ x: 100, y: 200 }, { x: 100, y: 220 }, { x: 110, y: 220 }, { x: 110, y: 200 }];
  const fit = { scale: 2, offX: 10, offY: 500 };
  const projection = reviewProjection(corners, fit)!;
  assert.deepEqual(projection.toScreen([0.25, 0.4]), [218, 90]);
  assert.deepEqual(projection.fromScreen([218, 90]), [0.25, 0.4]);
  const moved = reviewProjection(corners, { scale: 4, offX: -50, offY: 900 })!;
  assert.deepEqual(moved.toScreen([0.25, 0.4]), [366, 80]);
  assert.deepEqual(moved.fromScreen([366, 80]), [0.25, 0.4]);
  assert.equal(moved.metresPerPixel, 0.25);
  assert.equal(reviewProjection([corners[0], corners[1], corners[1], corners[0]], fit), null);
});

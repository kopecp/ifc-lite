/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DetectedWall } from './detect-walls';

const sheet = { widthMetres: 20, heightMetres: 10 };
const pixels = { width: 1000, height: 500 };

test('snapping works in physical centimetres and collapses reverse duplicates after resampling', async () => {
  const { proposalsFromPixels, wallLength, outline } = await import('./review-geometry');
  const first: DetectedWall = { a: [125.2, 100.15], b: [375.2, 100.15], thickness: 0.198, score: 0.8 };
  const reverse: DetectedWall = { ...first, a: [375, 100], b: [125, 100] };
  const proposals = proposalsFromPixels([first, reverse], pixels, sheet);
  assert.equal(proposals.length, 1);
  const wall = proposals[0];
  assert.equal(wall.thickness, 0.2);
  assert.equal(wallLength(wall, sheet), 5);
  const footprint = outline(wall, pixels, sheet).split(' ').map(pair => pair.split(',').map(Number));
  for (const [x, y] of footprint) {
    assert.ok(x === 125 || x === 375);
    assert.ok(Math.abs(Math.abs(y - 100) - 5) < 1e-8, '20 cm at 2 cm/px spans 5 pixels on each side');
  }
});

test('moving an axis stops at the paper edge and resizing a vertical wall keeps it vertical', async () => {
  const { adjustWall, wallLength } = await import('./review-geometry');
  const original = { a: [0.2, 0.1] as const, b: [0.2, 0.6] as const, thickness: 0.18, include: false, score: 0.84 };
  const moved = adjustWall(original, 'axis', [0.0512, 0.8], sheet);
  assert.equal(moved.b[1], 1);
  assert.equal(wallLength(moved, sheet), 5);
  assert.ok(Math.abs(moved.a[0] * sheet.widthMetres - 5.02) < 1e-8);
  const resized = adjustWall(moved, 'a', [-1, 0.1501], sheet);
  assert.equal(resized.a[0], resized.b[0]);
  assert.ok(Math.abs(wallLength(resized, sheet) - 3.5) < 1e-8);
  assert.equal(resized.include, false);
  assert.equal(adjustWall(resized, 'a', [0, 0.35], sheet), resized, 'dragging onto the other endpoint cannot collapse the wall');
});

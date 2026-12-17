/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { supplementProposals } from './supplement-proposals';
import type { DetectedWall } from './detect-walls';

test('local AI adds missed runs but does not duplicate, nudge or resize the measured wall', () => {
  const measured: DetectedWall = { a: [20, 10], b: [250, 10], thickness: 0.21, score: 0.7 };
  const duplicate: DetectedWall = { a: [235, 13], b: [31, 13], thickness: 0.26, score: 0.87 };
  const cross: DetectedWall = { a: [40, 10], b: [40, 300], thickness: 0.15, score: 0.7 };
  const second: DetectedWall = { ...measured, a: [20, 50], b: [250, 50] };
  assert.deepEqual(supplementProposals([measured], [duplicate, cross, second, cross], 0.01), [measured, cross, second]);
});

test('a broad wall replaces narrow finish strokes but leaves distinct partitions intact', () => {
  const stroke: DetectedWall = { a: [5, 10], b: [110, 10], thickness: 0.09, score: 0.95 };
  const opposite: DetectedWall = { ...stroke, a: [13, 21], b: [101, 21] };
  const partition: DetectedWall = { ...stroke, a: [5, 27], b: [111, 27] };
  const box: DetectedWall = { a: [7, 15.5], b: [108, 15.5], thickness: 0.5, score: 0.72 };
  assert.deepEqual(supplementProposals([stroke, opposite, partition], [box], 1 / 22), [partition, box]);
  const short: DetectedWall = { ...box, b: [42, 15.5] };
  assert.deepEqual(supplementProposals([stroke], [short], 1 / 22), [stroke]);
  assert.deepEqual(supplementProposals([stroke], [{ ...box, score: 0.3 }], 1 / 22), [stroke]);
});

test('a longer aligned proposal can recover one broken edge but not span a door gap', () => {
  const left: DetectedWall = { a: [5, 10], b: [110, 10], thickness: 0.39, score: 0.95 };
  const right: DetectedWall = { ...left, a: [132, 10], b: [200, 10] };
  const whole: DetectedWall = { a: [7, 11], b: [200, 11], thickness: 0.44, score: 0.72 };
  assert.deepEqual(supplementProposals([left], [whole], 1 / 22), [whole]);
  assert.deepEqual(supplementProposals([left, right], [whole], 1 / 22), [left, right]);
});

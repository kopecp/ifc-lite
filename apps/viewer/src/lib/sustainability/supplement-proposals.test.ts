/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import '@/test/setup-dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { supplementProposals } from './analyse-reference';
import type { DetectedWall } from './detect-walls';

test('local AI adds missed runs but does not duplicate, nudge or resize the measured wall', () => {
  const measured: DetectedWall = { a: [20, 10], b: [250, 10], thickness: 0.21, score: 0.7 };
  const duplicate: DetectedWall = { a: [235, 13], b: [31, 13], thickness: 0.26, score: 0.87 };
  const cross: DetectedWall = { a: [40, 10], b: [40, 300], thickness: 0.15, score: 0.7 };
  const second: DetectedWall = { ...measured, a: [20, 50], b: [250, 50] };
  assert.deepEqual(supplementProposals([measured], [duplicate, cross, second, cross], 0.01), [measured, cross, second]);
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AnalyticalSurface, Point3 } from '@/lib/sustainability/analytical-model';
import { grossArea, layoutSurfaces, sceneBounds, surfaceBuffers } from './surface-layout';

const view = { selected: '', zone: '', energy: true, roofs: true };
const wall: AnalyticalSurface = {
  id: 'W', kind: 'ExteriorWall', adjacent: ['a'],
  points: [[0, 3, 0], [4, 3, 0], [4, 3, 3], [0, 3, 3]],
  openings: [{ kind: 'Window', points: [[1, 3, 1], [3, 3, 1], [3, 3, 2], [1, 3, 2]] }],
};

test('a vertical window is a hole in the 3D wall, with an independent painted fill and the same inspection target', () => {
  const local = ([x, y, z]: Point3): Point3 => [x + 5_000_000, y - 100, z + 2000];
  const patches = layoutSurfaces([wall], local);
  const areas = patches.map(({ triangles, points }) =>
    triangles.reduce((sum, triangle) => sum + grossArea(triangle.map(index => points[index])), 0));
  assert.deepEqual(areas, [10, 2]);
  const { faceIds, positions } = surfaceBuffers(patches, view);
  assert.equal(positions.length, faceIds.length * 9);
  assert.deepEqual([...new Set(faceIds)], ['W']);
  assert.deepEqual(sceneBounds([wall], local).centre.toArray(), [5_000_002, -97, 2001.5]);
});

test('filtering by zone keeps shared walls and the roof toggle only affects the preview', () => {
  const shared: AnalyticalSurface = { ...wall, id: 'I', kind: 'InteriorWall', adjacent: ['a', 'b'] };
  const roof: AnalyticalSurface = { id: 'R', kind: 'Roof', adjacent: ['b'],
    points: [[0, 0, 3], [4, 0, 3], [4, 4, 3], [2, 4, 3], [2, 2, 3], [0, 2, 3]] };
  const geometry = layoutSurfaces([wall, shared, roof], p => p);
  const faces = (zone: string, roofs: boolean) => new Set(surfaceBuffers(geometry, { ...view, zone, roofs }).faceIds);
  assert.deepEqual(faces('a', true), new Set(['W', 'I']));
  assert.deepEqual(faces('b', false), new Set(['I']));
  assert.deepEqual(faces('b', true), new Set(['I', 'R']));
  assert.deepEqual(faces('', true), new Set(['W', 'I', 'R']));
  assert.equal(grossArea(roof.points), 12);
});

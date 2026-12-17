/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { cfdStl } from './export';
import type { CfdResult } from './types';

function tetrahedron(): CfdResult {
  return { version: 1, positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
    indices: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3], origin: [500000, 6000000, 100],
    diagnostics: { units: 'm', axes: 'IFC Z-up', algorithm: 'exterior-3d', extraction: 'source-faces', gapTolerance: .5, sealOpenings: true, inputTriangles: 4,
      outputTriangles: 4, outputVertices: 4, boundaryEdges: 0, nonManifoldEdges: 0, orientationErrors: 0,
      nonManifoldVertices: 0, degenerateTriangles: 0,
      sealedOpenings: 0, patchedHoles: 0, watertight: true, components: 1, volume: 1 / 6, area: (3 + Math.sqrt(3)) / 2,
      excludedTriangles: 0, excludedClasses: {}, selfIntersections: 0, warnings: [] } };
}

it('exports closed tetrahedron as binary STL with metric local coordinates and unit normals', () => {
  const bytes = cfdStl(tetrahedron()), data = new DataView(bytes.buffer);
  assert.equal(data.getUint32(80, true), 4);
  assert.equal(bytes.length, 84 + 4 * 50);
  assert.deepEqual([0, 1, 2].map(axis => data.getFloat32(84 + axis * 4, true)), [0, 0, -1]);
  for (let triangle = 0; triangle < 4; triangle++) {
    const offset = 84 + triangle * 50;
    assert.ok(Math.abs(Math.hypot(...[0, 1, 2].map(axis => data.getFloat32(offset + axis * 4, true))) - 1) < 1e-6);
    for (let value = 3; value < 12; value++) assert.ok(data.getFloat32(offset + value * 4, true) <= 1, 'rebased origin is not added to float32 STL');
  }
});

it('saves an open working mesh as indexed OBJ in source precision before STL is available', async () => {
  const { cfdObj } = await import('./export');
  const mesh = tetrahedron();
  mesh.positions[3] = 1.0000000003125;
  mesh.indices.splice(9);
  mesh.diagnostics.watertight = false;
  assert.throws(() => cfdStl(mesh), /validation/);
  const lines = (await cfdObj(mesh).text()).trim().split('\n');
  assert.ok(lines.includes('v 1.0000000003125 0 0'));
  assert.deepEqual(lines.filter(line => line.startsWith('f ')), ['f 1 3 2', 'f 1 2 4', 'f 1 4 3']);
});

it('refuses a failed shell and invalid triangles instead of exporting partial bytes', () => {
  const invalid = tetrahedron(); invalid.diagnostics.watertight = false;
  assert.throws(() => cfdStl(invalid), /validation/);
  const intersecting = tetrahedron();
  intersecting.diagnostics.selfIntersections = 1;
  assert.throws(() => cfdStl(intersecting), /validation/, 'edge closure alone cannot qualify an intersecting shell');
  assert.throws(() => cfdStl({ ...tetrahedron(), indices: [0, 0, 0] }), /Degenerate/);
  assert.throws(() => cfdStl({ ...tetrahedron(), indices: [0, 1, 50] }), /Invalid/);
  const rounded = tetrahedron();
  rounded.positions[0] = 1 - 1e-10;
  assert.throws(() => cfdStl(rounded), /Degenerate/, 'two vertices coincide at STL precision');
});

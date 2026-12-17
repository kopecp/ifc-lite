/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import * as scene from './preview-scene';

// Look along IFC +Y, with Z vertical and the origin at (400, 200) CSS px.
function view(distance: number) {
  const camera = new PerspectiveCamera(60, 2, .01, 100);
  camera.up.set(0, 0, 1);
  camera.position.set(0, -distance, 0);
  camera.lookAt(0, 0, 0);
  return camera;
}

it('marks single-incidence edges and leaves a shared crease unmarked', () => {
  assert.deepEqual(scene.inspectEdges({
    positions: [-1, 0, 0, 1, 0, 0, 0, 0, 1, 1, 1, 1],
    indices: [0, 1, 2, 2, 1, 3],
  }).boundary, new Uint32Array([0, 1, 0, 2, 1, 3, 2, 3]));
});

it('orders disconnected free rims by 3D length and keeps coincident IFC points distinct', () => {
  const analysis = scene.inspectEdges({
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 3, .1, 0, 0],
    indices: [0, 1, 2, 3, 4, 5],
  });
  assert.equal(analysis.count, 2);
  assert.deepEqual(analysis.group(0), new Uint32Array([3, 4, 3, 5, 4, 5]));
  assert.deepEqual(analysis.group(1), new Uint32Array([0, 1, 0, 2, 1, 2]));
  assert.equal(analysis.group(2), undefined);
});

it('prioritises the missing roof over a much larger filled sheet and selects its four free edges', () => {
  const analysis = scene.inspectEdges({
    positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, .5, .5, -1, 3, 0, 0, 90, 0, 0, 90, 80, 0],
    indices: [1, 0, 4, 2, 1, 4, 3, 2, 4, 0, 3, 4, 5, 6, 7],
  });
  assert.deepEqual(analysis.rim(0), [[0, 1], [0, 3], [1, 2], [2, 3]]);
  assert.equal(analysis.rim(1), undefined);
  assert.deepEqual(analysis.group(1), new Uint32Array([5, 6, 5, 7, 6, 7]));
});

it('marks a triple junction separately from its connected free edges', () => {
  const analysis = scene.inspectEdges({
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1],
    indices: [0, 1, 2, 1, 0, 3, 0, 1, 4],
  });
  assert.deepEqual(analysis.nonManifold, new Uint32Array([0, 1]));
  assert.equal(analysis.boundary.length, 12);
  assert.equal(analysis.rim(0), undefined);
  assert.equal(analysis.count, 1);
});

it('frames the full cube and zooms to the exterior side of the open roof', () => {
  const positions = [-1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1];
  const camera = new PerspectiveCamera(42, 1.17, .01, 100);
  const centre = new Vector3();
  camera.up.set(0, 0, 1);
  camera.position.copy(scene.fitFrame(camera, positions, centre, new Vector3(1, -1.3, .9), Math.sqrt(12) * 1.28));
  camera.lookAt(centre);
  camera.updateMatrixWorld();
  for (let i = 0; i < positions.length; i += 3) {
    const point = new Vector3().fromArray(positions, i).project(camera);
    assert.ok(Math.max(Math.abs(point.x), Math.abs(point.y)) <= .92001);
  }
  const rim = new Uint32Array([4, 5, 5, 6, 6, 7, 7, 4]);
  const frame = scene.boundaryFrame(camera, positions, rim, centre);
  assert.deepEqual(frame.target.toArray(), [0, 0, 1]);
  assert.ok(frame.position.z > 1);
  assert.ok(frame.position.distanceTo(frame.target) < camera.position.length());
  camera.position.copy(frame.position);
  camera.lookAt(frame.target);
  camera.updateMatrixWorld();
  for (const id of rim) {
    const point = new Vector3().fromArray(positions, 3 * id).project(camera);
    assert.ok(Math.max(Math.abs(point.x), Math.abs(point.y)) <= .68001);
  }
});

it('snaps just outside a rim in CSS pixels at different zoom levels and returns original vertex ids', () => {
  const pick = scene.createEdgePicker({
    positions: [0, 0, 1, -1, 0, 0, 1, 0, 0],
    indices: [2, 1, 0],
  });
  for (const distance of [2, 5, 10]) {
    const camera = view(distance);
    assert.deepEqual(pick(camera, 413, 206, 800, 400), [1, 2]);
    assert.equal(pick(camera, 413, 210, 800, 400), null);
    assert.equal(pick(camera, 400, 188, 800, 400), null);
  }
});

it('picks an interior triangulation edge even when a crease detector would omit it', () => {
  const pick = scene.createEdgePicker({
    positions: [-1, -1, -1, 1, 1, -1, 1, 1, 1, -1, -1, 1],
    indices: [0, 1, 2, 2, 3, 0],
  });
  assert.deepEqual(pick(view(5), 400, 200, 800, 400), [0, 2]);
});

it('prefers drawn rims and creases to a slightly nearer invisible seam', () => {
  // The seam crosses the pointer. The lower edge is three pixels away.
  const positions = [-1, 0, -.045, 1, 0, -.045, 1, 0, .045, -1, 0, .045, 0, 1, -.5];
  for (const adjacent of [[], [1, 0, 4]]) {
    const pick = scene.createEdgePicker({ positions, indices: [0, 1, 2, 2, 3, 0, ...adjacent] });
    assert.deepEqual(pick(view(5), 400, 200.5, 800, 400), [0, 1]);
  }
});

it('rejects occluded edges and still picks a visible rim slightly farther from the pointer', () => {
  const pick = (z: number) => scene.createEdgePicker({
    positions: [-1, 1, 0, 1, 1, 0, 0, 1, 1, -2, 0, z, 2, 0, z, 0, 0, 2],
    indices: [0, 1, 2, 5, 4, 3],
  })(view(5), 400, 200, 800, 400);
  assert.equal(pick(-1), null);
  assert.deepEqual(pick(-.08), [3, 4]);
});

it('distinguishes a coplanar seam from an edge behind a thin skin even at long range', () => {
  const camera = view(500);
  camera.far = 1000;
  camera.updateProjectionMatrix();
  const pick = (offset: number) => scene.createEdgePicker({
    positions: [-100, offset, 0, 100, offset, 0, 0, offset, 100, -200, 0, -100, 200, 0, -100, 0, 0, 200],
    indices: [0, 1, 2, 5, 4, 3],
  })(camera, 400, 200, 800, 400);
  assert.deepEqual(pick(0), [0, 1]);
  assert.equal(pick(.000001), null);
});

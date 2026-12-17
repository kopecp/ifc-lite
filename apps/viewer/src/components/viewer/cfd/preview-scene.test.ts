/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { PerspectiveCamera } from 'three';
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
  assert.deepEqual(scene.boundaryEdges({
    positions: [-1, 0, 0, 1, 0, 0, 0, 0, 1, 1, 1, 1],
    indices: [0, 1, 2, 2, 1, 3],
  }), new Uint32Array([0, 1, 0, 2, 1, 3, 2, 3]));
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

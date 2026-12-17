/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import assert from 'node:assert/strict';
import { beforeEach, it } from 'node:test';
import type { GeometryResult } from '@ifc-lite/geometry';
import { useViewerStore } from '@/store';
import { fixtureModel, fixtureModels } from '@/test/store-fixture';
import { emptyPlacementState } from '@/lib/model-placement/state';
import { collectCfdInput } from './source';

const bounds = { min: { x: 0, y: 0, z: -1 }, max: { x: 2, y: 0, z: 0 } };
function model(id: string, expressId: number, idOffset: number, origin: [number, number, number]) {
  const geometry: GeometryResult = { meshes: [{ expressId, ifcType: 'IfcWall',
    positions: Float32Array.of(0, 0, 0, 2, 0, 0, 0, 0, -1), normals: new Float32Array(9),
    indices: Uint32Array.of(0, 1, 2), origin, color: [1, 1, 1, 1] }], totalTriangles: 1, totalVertices: 3,
    coordinateInfo: { originShift: { x: 0, y: 0, z: 0 }, originalBounds: bounds, shiftedBounds: bounds, hasLargeCoordinates: false } };
  return { ...fixtureModel(id, { idOffset, entities: [{ expressId: 1, type: 'IfcWall' }] }), geometryResult: geometry };
}
const options = { modelIds: ['a', 'b'], visibleOnly: true, detailTolerance: .05, gapTolerance: .1, preserveCourtyards: true };
beforeEach(() => useViewerStore.getState().resetViewerState());

it('collects a federation in metres with placement applied once and preserves its origin', async () => {
  const a = model('a', 1, 0, [100, 5, -200]), b = model('b', 1001, 1000, [200, 1, -100]);
  useViewerStore.setState({ ...fixtureModels(a, b), modelPlacement: { ...emptyPlacementState(), placements: new Map([
    ['a', { translation: [10, 20, 3], rotation: { angle: 0, pivot: [0, 0, 0] }, locked: false }],
  ]) } });
  const { source } = await collectCfdInput(options, new AbortController().signal);
  const world = (vertex: number) => source.origin.map((value, axis) => value + source.positions[vertex * 3 + axis]);
  assert.deepEqual(world(0), [110, 220, 8]);
  assert.deepEqual(world(3), [200, 100, 1]);
  assert.deepEqual(source.indices, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(source.sources.map(source => source.triangles), [1, 1]);
  assert.deepEqual(source.parts, [
    { firstTriangle: 0, triangleCount: 1, ifcType: 'IfcWall' },
    { firstTriangle: 1, triangleCount: 1, ifcType: 'IfcWall' },
  ]);
  assert.deepEqual([...a.geometryResult.meshes[0].positions], [0, 0, 0, 2, 0, 0, 0, 0, -1], 'source buffers are unchanged');
});

it('honours source selection, global hide and hidden models without leaking a second model', async () => {
  const a = model('a', 1, 0, [0, 0, 0]), b = model('b', 1001, 1000, [20, 0, 0]);
  useViewerStore.setState({ ...fixtureModels(a, b), hiddenEntities: new Set([1001]) });
  const visible = await collectCfdInput(options, new AbortController().signal);
  assert.equal(visible.source.indices.length, 3);
  assert.deepEqual(visible.source.sources.map(source => source.triangles), [1, 0]);
  const all = await collectCfdInput({ ...options, visibleOnly: false }, new AbortController().signal);
  assert.equal(all.source.indices.length, 6);
  const onlyB = await collectCfdInput({ ...options, modelIds: ['b'], visibleOnly: false }, new AbortController().signal);
  assert.equal(onlyB.source.indices.length, 3);
  assert.deepEqual(onlyB.source.sources.map(source => source.id), ['b']);
  useViewerStore.setState({ ...fixtureModels(a, { ...b, visible: false }), hiddenEntities: new Set() });
  assert.equal((await collectCfdInput(options, new AbortController().signal)).source.indices.length, 3);
});

it('a source snapshot becomes stale when visibility changes and an aborted request collects nothing', async () => {
  useViewerStore.setState(fixtureModels(model('a', 1, 0, [0, 0, 0])));
  const input = await collectCfdInput({ ...options, modelIds: ['a'] }, new AbortController().signal);
  useViewerStore.setState({ hiddenEntities: new Set([1]) });
  assert.equal(input.current(useViewerStore.getState()), false);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(collectCfdInput({ ...options, modelIds: ['a'] }, controller.signal), { name: 'AbortError' });
});

it('keeps a shell during cache writes but detects replaced geometry on the same model', async () => {
  const a = model('a', 1, 0, [0, 0, 0]);
  useViewerStore.setState(fixtureModels(a));
  const snapshot = await collectCfdInput({ ...options, modelIds: ['a'] }, new AbortController().signal);
  const state = useViewerStore.getState();
  assert.ok(snapshot.current({ ...state, models: new Map([['a', { ...a, cacheState: 'hit' }]]) }));
  const updated = model('a', 1, 0, [3, 0, 0]);
  assert.ok(!snapshot.current({ ...state, models: new Map([['a', { ...a, geometryResult: updated.geometryResult }]]) }));
});

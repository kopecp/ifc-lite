/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import assert from 'node:assert/strict';
import { beforeEach, it } from 'node:test';
import type { GeometryResult } from '@ifc-lite/geometry';
import { IfcParser } from '@ifc-lite/parser';
import { MutablePropertyView, StoreEditor } from '@ifc-lite/mutations';
import { useViewerStore } from '@/store';
import { toGlobalIdFromModels } from '@/store/globalId';
import { fixtureModel, fixtureModels } from '@/test/store-fixture';
import { emptyPlacementState } from '@/lib/model-placement/state';
import { setOpfsAnalysisBacking } from '@/services/opfs-cache/opfs-analysis-backing';
import { decodeOpfsCpuGeometry, encodeOpfsCpuGeometry } from '@/services/opfs-cache/opfs-cpu-geometry';
import { collectCfdInput } from './source';

const bounds = { min: { x: 0, y: 0, z: -1 }, max: { x: 2, y: 0, z: 0 } };
function model(id: string, expressId: number, idOffset: number, origin: [number, number, number]) {
  const geometry: GeometryResult = { meshes: [{ expressId, ifcType: 'IfcWall',
    positions: Float32Array.of(0, 0, 0, 2, 0, 0, 0, 0, -1), normals: new Float32Array(9),
    indices: Uint32Array.of(0, 1, 2), origin, color: [1, 1, 1, 1] }], totalTriangles: 1, totalVertices: 3,
    coordinateInfo: { originShift: { x: 0, y: 0, z: 0 }, originalBounds: bounds, shiftedBounds: bounds, hasLargeCoordinates: false } };
  return { ...fixtureModel(id, { idOffset, entities: [{ expressId: 1, type: 'IfcWall' }] }), geometryResult: geometry };
}
const options = { modelIds: ['a', 'b'], visibleOnly: true, gapTolerance: .5, sealOpenings: true, allowWrap: true };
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
  assert.deepEqual(source.parts.map(({ firstTriangle, triangleCount, ifcType }) => ({ firstTriangle, triangleCount, ifcType })), [
    { firstTriangle: 0, triangleCount: 1, ifcType: 'IfcWall' },
    { firstTriangle: 1, triangleCount: 1, ifcType: 'IfcWall' },
  ]);
  assert.notEqual(source.parts[0].elementId, source.parts[1].elementId);
  assert.deepEqual([...a.geometryResult.meshes[0].positions], [0, 0, 0, 2, 0, 0, 0, 0, -1], 'source buffers are unchanged');
});

async function facade(id: string, idOffset: number) {
  const step = `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#10=IFCPROJECT('0000000000000000000010',$,'CFD',$,$,$,$,$,$);
#1=IFCWALL('0000000000000000000001',$,'Outer wall',$,$,$,$,$,$);
#2=IFCWALL('0000000000000000000002',$,'Other wall',$,$,$,$,$,$);
#3=IFCWINDOW('0000000000000000000003',$,'Glass and frame',$,$,$,$,$,$,$,$,$,$);
#4=IFCDOOR('0000000000000000000004',$,'Door',$,$,$,$,$,$,$,$,$,$);
#5=IFCOPENINGELEMENT('0000000000000000000005',$,'Opening',$,$,$,$,$,.OPENING.);
#6=IFCRELFILLSELEMENT('0000000000000000000006',$,$,$,#5,#3);
#7=IFCRELVOIDSELEMENT('0000000000000000000007',$,$,$,#1,#5);
ENDSEC;
END-ISO-10303-21;`;
  const ifcDataStore = await new IfcParser().parseColumnar(new TextEncoder().encode(step).buffer, { disableWorkerScan: true });
  const m = model(id, 1, idOffset, [0, 0, 0]);
  const { models } = fixtureModels(m);
  // The untyped window meshes straddle their host in the export stream.
  const meshes = [3, 1, 3, 2, 4, 5].map(local => ({
    ...m.geometryResult.meshes[0], ifcType: undefined, expressId: toGlobalIdFromModels(models, id, local),
  }));
  return { ...m, maxExpressId: 7, ifcDataStore, geometryResult: {
    ...m.geometryResult, meshes, totalTriangles: meshes.length, totalVertices: 3 * meshes.length,
  } };
}

it('links multipart windows to the visible host in their own model through the unmeshed opening', async () => {
  const models = fixtureModels(await facade('a', 0), await facade('b', 1000));
  useViewerStore.setState(models);
  const { source } = await collectCfdInput(options, new AbortController().signal);
  const [glass, wall, frame, , door, secondGlass, secondWall] = source.parts;
  const classes = ['IfcWindow', 'IfcWall', 'IfcWindow', 'IfcWall', 'IfcDoor'];
  assert.deepEqual(source.parts.map(part => part.ifcType), [...classes, ...classes]);
  assert.ok(wall.elementId && secondWall.elementId && glass.elementId);
  assert.notEqual(wall.elementId, secondWall.elementId);
  assert.equal(frame.elementId, glass.elementId);
  assert.equal(glass.hostElementId, wall.elementId);
  assert.equal(frame.hostElementId, wall.elementId);
  assert.equal(secondGlass.hostElementId, secondWall.elementId);
  assert.equal(door.hostElementId, undefined);
  const geometric = await collectCfdInput({ ...options, sealOpenings: false }, new AbortController().signal);
  assert.ok(geometric.source.parts.every(part => part.hostElementId === undefined));
  assert.deepEqual(geometric.source.indices, source.indices);

  useViewerStore.setState({ hiddenEntities: new Set([1001]) });
  const visible = await collectCfdInput(options, new AbortController().signal);
  assert.equal(visible.source.parts.filter(part => part.hostElementId !== undefined).length, 2);
  assert.equal(visible.source.parts[5].hostElementId, undefined);
});

it('uses edited IfcRelVoidsElement and IfcRelFillsElement endpoints and rejects ambiguous or deleted links', async () => {
  const a = await facade('a', 0);
  const view = new MutablePropertyView(null, 'a'), editor = new StoreEditor(a.ifcDataStore, view);
  useViewerStore.setState({ ...fixtureModels(a), mutationViews: new Map([['a', view]]) });
  const collect = () => collectCfdInput({ ...options, modelIds: ['a'] }, new AbortController().signal);
  const initial = await collect();
  editor.setPositionalAttribute(7, 4, '#2');
  editor.setPositionalAttribute(6, 5, '#4');
  assert.ok(!initial.current(useViewerStore.getState()));
  const [glass, , , otherWall, door] = (await collect()).source.parts;
  assert.equal(glass.hostElementId, undefined);
  assert.ok(otherWall.elementId);
  assert.equal(door.hostElementId, otherWall.elementId);
  editor.addEntity('IfcRelVoidsElement', ['0000000000000000000008', null, null, null, '#1', '#5']);
  assert.equal((await collect()).source.parts[4].hostElementId, undefined);
  view.deleteEntity(7);
  const { parts } = (await collect()).source;
  assert.equal(parts[4].hostElementId, parts[1].elementId);
  view.deleteEntity(5);
  assert.equal((await collect()).source.parts[4].hostElementId, undefined);
});

it('honours source selection, global hide and hidden models without leaking a second model', async () => {
  const a = model('a', 1, 0, [0, 0, 0]), b = model('b', 1001, 1000, [20, 0, 0]);
  useViewerStore.setState({ ...fixtureModels(a, b), hiddenEntities: new Set([1001]) });
  const visible = await collectCfdInput(options, new AbortController().signal);
  assert.equal(visible.source.indices.length, 3);
  assert.equal(visible.source.filterDetails, true);
  assert.equal(visible.source.visibilityExcludedTriangles, 1);
  assert.deepEqual(visible.source.sources.map(source => source.triangles), [1, 0]);
  const all = await collectCfdInput({ ...options, visibleOnly: false, filterDetails: false }, new AbortController().signal);
  assert.equal(all.source.indices.length, 6);
  assert.equal(all.source.visibilityExcludedTriangles, 0);
  assert.equal(all.source.filterDetails, false);
  const onlyB = await collectCfdInput({ ...options, modelIds: ['b'], visibleOnly: false }, new AbortController().signal);
  assert.equal(onlyB.source.indices.length, 3);
  assert.deepEqual(onlyB.source.sources.map(source => source.id), ['b']);
  useViewerStore.setState({ ...fixtureModels(a, { ...b, visible: false }), hiddenEntities: new Set() });
  const hidden = await collectCfdInput(options, new AbortController().signal);
  assert.equal(hidden.source.indices.length, 3);
  assert.equal(hidden.source.visibilityExcludedTriangles, 1);
  assert.deepEqual(hidden.source.sources.map(source => source.id), ['a']);
});

it('#12980 restores the same visible CFD facade after OPFS reopen, with each remeshed occurrence included once', async () => {
  const a = model('a', 1, 0, [0, 0, 0]), b = await facade('b', 1000);
  const collect = () => collectCfdInput(options, new AbortController().signal);
  useViewerStore.setState({ ...fixtureModels(a, b), hiddenEntities: new Set([1002]),
    modelPlacement: { ...emptyPlacementState(), placements: new Map([
      ['b', { translation: [10, 0, 0], rotation: { angle: 0, pivot: [0, 0, 0] }, locked: false }],
    ]) } });
  const cold = (await collect()).source;
  const flat = (await facade('b', 0)).geometryResult.meshes;
  const cpu = await encodeOpfsCpuGeometry(flat, b.geometryResult.coordinateInfo);
  setOpfsAnalysisBacking(b.ifcDataStore, {
    flatEvidence: flat, readMeshes: () => decodeOpfsCpuGeometry(cpu, flat.length),
  });
  const reopened = { ...b, geometryResult: { ...b.geometryResult, meshes: [] } };
  useViewerStore.setState(fixtureModels(a, reopened));
  const warm = (await collect()).source;
  assert.deepEqual(warm.parts, cold.parts);
  assert.deepEqual(warm.positions, cold.positions);
  assert.equal(warm.visibilityExcludedTriangles, 1, 'hidden wall counted, opening cutter ignored');
  assert.equal(warm.parts[1].hostElementId, warm.parts[2].elementId);
  assert.equal(warm.positions[9], 10, 'the cached model is placed exactly once');
  assert.equal(reopened.geometryResult.meshes.length, 0, 'analysis leaves the GPU snapshot untouched');

  const replacement = { ...b.geometryResult.meshes[0], origin: [4, 0, 0] satisfies [number, number, number] };
  useViewerStore.setState(fixtureModels(a, { ...b, geometryResult: { ...b.geometryResult, meshes: [replacement] } }));
  const updated = (await collect()).source;
  assert.equal(updated.parts.filter(p => p.ifcType === 'IfcWindow').length, 1);
  assert.equal(updated.positions.at(-9), 14);
});

it('#12980 refuses a partial CFD export if a selected snapshot cannot supply its flat meshes', async () => {
  const a = model('a', 1, 0, [0, 0, 0]), b = await facade('b', 1000);
  const collect = () => collectCfdInput(options, new AbortController().signal);
  useViewerStore.setState(fixtureModels(a, { ...b, geometryResult: { ...b.geometryResult, meshes: [] } }));
  await assert.rejects(collect(), 'missing snapshot backing must not publish the other building alone');
  setOpfsAnalysisBacking(b.ifcDataStore, {
    flatEvidence: [{ expressId: 1 }, { expressId: 2 }],
    readMeshes: async () => [a.geometryResult.meshes[0]],
  });
  await assert.rejects(collect(), 'a missing wall in the CPU snapshot must fail closed');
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

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import '@/test/setup-dom.js';
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { useViewerStore } from '@/store';
import { seedModelingSession, MODEL_ID, STOREY, UPPER_STOREY } from '@/test/modeling-session-fixture';
import { emptyPlacementState } from '@/lib/model-placement/state';
import { placementFrameKey } from '@/lib/model-placement/persistence';
import { storeyWallAxes } from '@/lib/snap/sources/semantic-walls';
import { readWallJoinRels } from '@ifc-lite/create';
import { setRequestRemesh, type RemeshRequest } from '@/lib/commands/modeling/transaction';

const initialState = useViewerStore.getState();
const proposals = [
  { a: [0.1, 0.25] as const, b: [0.7, 0.25] as const, thickness: 0.2, score: 0.9 },
  { a: [0.7, 0.25] as const, b: [0.7, 0.75] as const, thickness: 0.3, score: 0.8 },
];
let restoreRemesh = () => {};
let remeshed: RemeshRequest[] = [];
async function seed(unit: 'metre' | 'millimetre' = 'metre') {
  await seedModelingSession({ unit, storeyOffset: [3, 4] });
  useViewerStore.setState({ collabRole: null, collabRoomId: null, modelPlacement: emptyPlacementState() });
  useViewerStore.getState().enterModelWorkspace({ modelId: MODEL_ID, storeyId: STOREY });
  useViewerStore.setState({ appearanceReferences: new Map([['drawing', {
    id: 'drawing', sourceId: 'image', assetId: 'a'.repeat(64), frameKey: placementFrameKey(useViewerStore.getState()),
    cornersIfcWorld: [[10, 20, 0], [20, 20, 0], [20, 12, 0], [10, 12, 0]], visible: true, locked: false, opacity: 1,
  }]]) });
}
beforeEach(async () => {
  useViewerStore.setState(initialState, true);
  await seed();
  remeshed = [];
  restoreRemesh = setRequestRemesh((_get, request) => { remeshed.push(request); });
});
afterEach(() => {
  restoreRemesh();
  useViewerStore.getState().exitModelWorkspace();
  useViewerStore.setState(initialState, true);
});

for (const unit of ['metre', 'millimetre'] as const) test(`accepted normalized raster proposals create IFC walls in storey-local metres and undo as one batch (${unit})`, async () => {
  const { resolveWallTarget, commitWalls } = await import('./commit-walls');
  await seed(unit);
  const target = resolveWallTarget('drawing');
  assert.equal(target.widthMetres, 10);
  assert.equal(target.heightMetres, 8);
  assert.equal(target.wallHeight, 3);
  const result = commitWalls(target, proposals, target.wallHeight);
  assert.ok(result.ok, result.ok ? '' : result.reason);
  assert.equal(result.expressIds.length, 2);
  const s = useViewerStore.getState(), view = s.mutationViews.get(MODEL_ID)!;
  const axes = storeyWallAxes(s.models.get(MODEL_ID)!.ifcDataStore!, view, STOREY)
    .filter(wall => result.expressIds.includes(wall.expressId));
  assert.equal(axes.length, 2);
  assert.equal(readWallJoinRels(s.models.get(MODEL_ID)!.ifcDataStore!, view).length, 1, 'an L joint trims the wall bodies');
  const expected = [[[8, 14], [14, 14]], [[14, 14], [14, 10]]];
  axes.forEach((wall, index) => [wall.a, wall.b].forEach((point, end) => point.forEach((value, axis) => {
    assert.ok(Math.abs(value - expected[index][end][axis]) < 1e-7, 'the IFC axis matches the calibrated storey-local coordinates');
  })));
  assert.equal(remeshed.length, 1);
  assert.deepEqual(remeshed[0].expressIds, result.expressIds);
  for (const id of result.expressIds) assert.equal(view.getNewEntity(id)?.type.toUpperCase(), 'IFCWALL');
  assert.equal(commitWalls(target, proposals, 3).ok, false, 'double-click acceptance cannot add the walls twice');
  const refreshed = resolveWallTarget('drawing');
  assert.equal(commitWalls(refreshed, [proposals[0]], 3).ok, false, 'a new review cannot duplicate an existing axis');
  useViewerStore.getState().undo(MODEL_ID);
  assert.equal(readWallJoinRels(s.models.get(MODEL_ID)!.ifcDataStore!, view).length, 0);
  for (const id of result.expressIds) assert.equal(view.getNewEntity(id), null);
  useViewerStore.getState().redo(MODEL_ID);
  for (const id of result.expressIds) assert.ok(view.getNewEntity(id));
  assert.equal(useViewerStore.getState().appearanceReferences.get('drawing'), target.reference);
});

test('a layered proposal writes an IFC layer set, usage and materials in the wall undo batch', async () => {
  const { resolveWallTarget, commitWalls } = await import('./commit-walls');
  const target = resolveWallTarget('drawing');
  const layers = [{ name: 'Brick', thickness: 0.15, conductivity: 0.69 }, { name: 'Wool', thickness: 0.05 }];
  assert.equal(commitWalls(target, [{ ...proposals[1], layers }], 3).ok, false, 'wrong layer sum');
  const result = commitWalls(target, [{ ...proposals[0], layers }], 3);
  assert.ok(result.ok, result.ok ? '' : result.reason);
  const s = useViewerStore.getState(), view = s.mutationViews.get(MODEL_ID)!;
  const types = () => view.getNewEntities().map(e => e.type.toUpperCase());
  assert.equal(types().filter(type => type === 'IFCMATERIALLAYER').length, 2);
  assert.ok(types().includes('IFCMATERIALLAYERSETUSAGE'));
  assert.ok(types().includes('IFCRELASSOCIATESMATERIAL'));
  s.undo(MODEL_ID);
  assert.equal(view.getNewEntity(result.expressIds[0]), null);
  assert.ok(!types().includes('IFCRELASSOCIATESMATERIAL'));
  s.redo(MODEL_ID);
  assert.ok(types().includes('IFCMATERIALLAYERSETUSAGE'));
});

test('wall acceptance rejects duplicates and invalid normalized input without partial writes', async () => {
  const { resolveWallTarget, commitWalls, MAX_DETECTED_WALLS } = await import('./commit-walls');
  const target = resolveWallTarget('drawing');
  const before = useViewerStore.getState().mutationViews.get(MODEL_ID)!.getNewEntities().length;
  for (const walls of [
    [proposals[0], { ...proposals[0], a: proposals[0].b, b: proposals[0].a }],
    [proposals[0], { ...proposals[1], a: [25, 30] as const }],
    Array.from({ length: MAX_DETECTED_WALLS + 1 }, () => proposals[0]),
  ]) assert.equal(commitWalls(target, walls, 3).ok, false);
  assert.equal(useViewerStore.getState().mutationViews.get(MODEL_ID)!.getNewEntities().length, before);
  assert.equal(remeshed.length, 0);
});

for (const change of ['reference', 'floor', 'model-placement', 'permission'] as const) test(`wall acceptance refuses a changed ${change}`, async () => {
  const { resolveWallTarget, commitWalls } = await import('./commit-walls');
  const target = resolveWallTarget('drawing');
  const s = useViewerStore.getState();
  if (change === 'reference') useViewerStore.setState({ appearanceReferences: new Map([['drawing', { ...target.reference, opacity: 0.5 }]]) });
  if (change === 'floor') s.setSessionStorey(UPPER_STOREY);
  if (change === 'model-placement') useViewerStore.setState({ modelPlacement: { ...s.modelPlacement } });
  if (change === 'permission') useViewerStore.setState({ collabRoomId: 'room', collabRole: 'viewer' });
  assert.equal(commitWalls(target, proposals, 3).ok, false);
  assert.equal(s.mutationViews.get(MODEL_ID)!.getNewEntities().length, 0);
});

test('wall target rejects a drawing on another floor or a non-affine quad', async () => {
  const { resolveWallTarget } = await import('./commit-walls');
  useViewerStore.getState().setSessionStorey(UPPER_STOREY);
  assert.throws(() => resolveWallTarget('drawing'), /selected floor/);
  useViewerStore.getState().setSessionStorey(STOREY);
  const reference = useViewerStore.getState().appearanceReferences.get('drawing')!;
  useViewerStore.setState({ appearanceReferences: new Map([['drawing', { ...reference,
    cornersIfcWorld: [reference.cornersIfcWorld[0], reference.cornersIfcWorld[1], [21, 12, 0], reference.cornersIfcWorld[3]],
  }]]) });
  assert.throws(() => resolveWallTarget('drawing'), /affine/);
});

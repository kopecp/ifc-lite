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
import { ownReference, type RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import { resolveSheetLevel, restoredSheetStoreys, sheetLevels, sheetLevelSettings } from './sheet-levels';

const initial = useViewerStore.getState();
beforeEach(async () => {
  useViewerStore.setState(initial, true);
  await seedModelingSession({ unit: 'millimetre', storeyOffset: [3, 4] });
  useViewerStore.setState({ modelPlacement: emptyPlacementState() });
  useViewerStore.getState().enterModelWorkspace({ modelId: MODEL_ID, storeyId: STOREY });
});
afterEach(() => {
  useViewerStore.getState().exitModelWorkspace();
  useViewerStore.setState(initial, true);
});
function sheet(z: number): RegisteredAppearanceReference {
  return { id: 'drawing', sourceId: 'image', assetId: 'a'.repeat(64), frameKey: placementFrameKey(useViewerStore.getState()),
    cornersIfcWorld: [[10, 20, z], [20, 20, z], [20, 12, z], [10, 12, z]], visible: true, locked: false, opacity: 1 };
}

test('level choices follow live millimetre workplanes and keep XY and heading when changing floors', () => {
  const state = useViewerStore.getState();
  const place = { translation: [10, 20, 1] as const, rotation: { angle: Math.PI / 2, pivot: [0, 0, 0] as const }, locked: false };
  const levels = sheetLevels({ ...state, modelPlacement: { ...state.modelPlacement, placements: new Map([[MODEL_ID, place]]) } });
  assert.deepEqual(levels.map(row => row.storeyId), [STOREY, UPPER_STOREY]);
  assert.deepEqual(levels.map(row => row.elevation), [0, 3]);
  assert.equal(levels[1].label, 'L1 · +3.00 m');
  const base = sheetLevelSettings(levels[0]);
  assert.deepEqual([base.offsetU, base.offsetV, base.offsetW], [6, 23, 1]);
  assert.ok(Math.abs(base.rotationDegrees - 90) < 1e-8);
  const moved = sheetLevelSettings(levels[1], { ...base, offsetU: 14, offsetV: -7, rotationDegrees: -12 });
  assert.deepEqual([moved.offsetU, moved.offsetV, moved.offsetW, moved.rotationDegrees], [14, -7, 4, -12]);
  assert.equal(resolveSheetLevel(sheet(4), levels)?.storeyId, UPPER_STOREY);
  assert.equal(resolveSheetLevel(sheet(3), levels), undefined, 'local elevation differs from the placed floor');
});

test('level identity disambiguates coplanar floors and refuses a different model or obsolete GUID', () => {
  const state = useViewerStore.getState(), [, level] = sheetLevels(state);
  const ref = sheet(3), duplicate = { ...level, storeyId: 99, globalId: 'other' };
  assert.equal(level.globalId, '2hQBAVPOr5VxhS3Jl0O47i');
  assert.equal(resolveSheetLevel(ref, [level, duplicate]), undefined);
  assert.equal(resolveSheetLevel({ ...ref, storey: level }, [level, duplicate]), level);
  assert.equal(resolveSheetLevel({ ...ref, storey: level }, [{ ...level, modelId: 'structure' }]), undefined);
  assert.equal(resolveSheetLevel({ ...ref, storey: level }, [{ ...level, globalId: 'different' }]), undefined);
  assert.equal(resolveSheetLevel({ ...sheet(2.9), storey: level }, [level]), undefined);
  const snapshot = ownReference({ ...ref, storey: level });
  assert.deepEqual(snapshot.storey, { modelId: MODEL_ID, storeyId: UPPER_STOREY, globalId: level.globalId });
  assert.ok(Object.isFrozen(snapshot.storey));
  assert.throws(() => ownReference({ ...ref, storey: { ...level, storeyId: 1.5 } }), /storey/);
  assert.throws(() => ownReference({ ...ref, storey: { ...level, modelId: '' } }), /storey/);
});

test('a same-height sheet from a federation cannot generate walls in another model', async () => {
  const { resolveWallTarget } = await import('./commit-walls');
  const state = useViewerStore.getState(), [ground] = sheetLevels(state);
  const ref = { ...sheet(0), storey: { ...ground, modelId: 'structure' } };
  useViewerStore.setState({ appearanceReferences: new Map([[ref.id, ref]]) });
  assert.throws(() => resolveWallTarget(ref.id), /assigned to this drawing/);
  const owner = state.models.get(MODEL_ID)!;
  const copies = new Map(state.models).set('copy', { ...owner, id: 'copy', idOffset: 1_000_000 });
  assert.equal(restoredSheetStoreys({ ...state, models: copies }, [ref])[0].storey?.modelId, 'structure',
    'two copies expose identical GlobalIds, so preserve the original binding');
  copies.set('copy', { ...copies.get('copy')!, projectAccess: 'linked' });
  assert.deepEqual(sheetLevels({ ...state, models: copies }, 'copy'), []);
});

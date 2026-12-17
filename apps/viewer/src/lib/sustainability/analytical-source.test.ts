/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import '@/test/setup-dom.js';
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { useViewerStore } from '@/store';
import { registerEnglish } from '@/i18n';
import { analyticalEn } from '@/i18n/catalogues/analytical.en';
import { seedModelingSession, MODEL_ID, STOREY, UPPER_STOREY } from '@/test/modeling-session-fixture';
import { fixtureModel } from '@/test/store-fixture';
import { toGlobalIdFromModels } from '@/store/globalId';
import { placementFrameKey } from '@/lib/model-placement/persistence';
import { emptyPlacementState } from '@/lib/model-placement/state';
import { setRequestRemesh } from '@/lib/commands/modeling/transaction';
import { commitWalls, resolveWallTarget } from './commit-walls';
import { collectAnalyticalInput, type AnalyticalOptions } from './analytical-source';
import { spaceToScene } from './analytical-frame';

registerEnglish(analyticalEn);
const initial = useViewerStore.getState();
const options: AnalyticalOptions = { modelId: MODEL_ID, storeyIds: [STOREY], method: 'walls', defaultHeight: 4, tolerance: .15 };
let restore = () => {};
beforeEach(async () => {
  useViewerStore.setState(initial, true);
  await seedModelingSession({ unit: 'millimetre', storeyOffset: [3, 4] });
  useViewerStore.setState({ modelPlacement: emptyPlacementState() });
  useViewerStore.getState().enterModelWorkspace({ modelId: MODEL_ID, storeyId: STOREY });
  useViewerStore.setState({ appearanceReferences: new Map([['drawing', {
    id: 'drawing', sourceId: 'image', assetId: 'a'.repeat(64), frameKey: placementFrameKey(useViewerStore.getState()),
    cornersIfcWorld: [[10, 20, 0], [20, 20, 0], [20, 12, 0], [10, 12, 0]], visible: true, locked: false, opacity: 1,
  }]]) });
  restore = setRequestRemesh(() => {});
});
afterEach(() => {
  restore();
  useViewerStore.getState().exitModelWorkspace();
  useViewerStore.setState(initial, true);
});

test('a calibrated, layered IFC wall and its hosted window round-trip to the same metre frame as the PDF', async () => {
  const layers = [{ name: 'Brick', thickness: .18, conductivity: .72 }, { name: 'Insulation', thickness: .12 }];
  const made = commitWalls(resolveWallTarget('drawing'), [{ a: [.1, .25], b: [.7, .25], thickness: .3, layers, score: .9 }], 2.85);
  assert.ok(made.ok, made.ok ? '' : made.reason);
  const win = useViewerStore.getState().addHostedFill(MODEL_ID, made.expressIds[0], {
    kind: 'window', params: { Offset: 3, Sill: .8, Width: 1.2, Height: 1.4 },
  }, 'window');
  assert.ok(!('error' in win), 'error' in win ? win.error : '');
  const input = await collectAnalyticalInput(options, new AbortController().signal);
  const [level] = input.source.storeys;
  assert.equal(level.height, 3, 'use the next storey even when only one floor was selected');
  const wall = level.walls.find(entry => entry.id === '#' + made.expressIds[0]);
  assert.ok(wall);
  assert.deepEqual(wall.a, [11, 18]);
  assert.deepEqual(wall.b, [17, 18]);
  assert.equal(wall.height, 2.85);
  assert.deepEqual(wall.layers, [layers[0], { ...layers[1], conductivity: undefined }]);
  assert.equal(wall.openings?.length, 1);
  const cut = wall.openings![0];
  assert.equal(cut.kind, 'Window');
  assert.deepEqual(cut.centre, [14, 18, 1.5]);
  assert.ok(Math.abs(cut.width - 1.2) < 1e-8 && Math.abs(cut.height - 1.4) < 1e-8);
  assert.equal(input.current(useViewerStore.getState()), true);
  assert.equal(input.selectWall?.('#9999999'), false);
  assert.equal(input.selectWall?.(wall.id), true);
  const selected = useViewerStore.getState();
  assert.deepEqual(selected.selectedEntity, { modelId: MODEL_ID, expressId: made.expressIds[0] });
  assert.equal(selected.selectedEntityId, made.expressIds[0]);
  assert.deepEqual([...selected.selectedEntityIds], [made.expressIds[0]]);
  useViewerStore.getState().undo(MODEL_ID);
  assert.equal(input.current(useViewerStore.getState()), false, 'do not export an out-of-date review');
  assert.equal(input.selectWall?.(wall.id), false);
});

test('storey isolation, cancellation and spatial rebase', async () => {
  const made = useViewerStore.getState().addWall(MODEL_ID, UPPER_STOREY, {
    Start: [1, 0, 0], End: [4, 0, 0], Thickness: .2, Height: 2.75,
  });
  assert.ok(!('error' in made));
  const lower = await collectAnalyticalInput(options, new AbortController().signal);
  assert.ok(lower.source.storeys.every(level => level.walls.every(wall => wall.id !== '#' + made.expressId)));
  const input = await collectAnalyticalInput({ ...options, storeyIds: [UPPER_STOREY] }, new AbortController().signal);
  assert.equal(input.source.storeys.length, 1);
  assert.equal(input.source.storeys[0].elevation, 3);
  assert.equal(input.source.storeys[0].height, 2.75);
  const map = spaceToScene(useViewerStore.getState(), MODEL_ID, [3, 4, 3]);
  assert.deepEqual(map?.([1, 0, 0]), [4, 4, 3]);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(collectAnalyticalInput(options, controller.signal), { name: 'AbortError' });
});

test('selecting a boundary restores its model, upper level and federated renderer selection', async () => {
  const made = useViewerStore.getState().addWall(MODEL_ID, UPPER_STOREY, {
    Start: [1, 0, 0], End: [4, 0, 0], Thickness: .2, Height: 2.75,
  });
  assert.ok(!('error' in made));
  const source = useViewerStore.getState().models.get(MODEL_ID)!;
  const models = new Map([
    ['other', fixtureModel('other')],
    [MODEL_ID, { ...source, idOffset: 1_000_000 }],
  ]);
  useViewerStore.setState({ models });
  const input = await collectAnalyticalInput({ ...options, storeyIds: [UPPER_STOREY] }, new AbortController().signal);
  assert.equal(input.selectWall?.('#' + made.expressId), true);
  const current = useViewerStore.getState();
  assert.equal(current.session?.storeyId, UPPER_STOREY);
  assert.deepEqual(current.selectedEntity, { modelId: MODEL_ID, expressId: made.expressId });
  assert.equal(current.selectedEntityId, toGlobalIdFromModels(models, MODEL_ID, made.expressId));
});

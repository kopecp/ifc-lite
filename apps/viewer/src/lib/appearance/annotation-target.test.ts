/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import '@/test/setup-dom.js';
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Renderer } from '@ifc-lite/renderer';
import { useViewerStore } from '@/store';
import { seedModelingSession, MODEL_ID, STOREY } from '@/test/modeling-session-fixture';
import { texturedProductPng } from '@/test/textured-product-fixture';
import { emptyPlacementState } from '@/lib/model-placement/state';
import { placementFrameKey } from '@/lib/model-placement/persistence';
import { createAnnotationFromReference } from './create-annotation';
import { createAppearancePlanner } from './planner-worker-client';
import { appearanceAssets, modelAppearanceAssets } from './model-assets';

const initialState = useViewerStore.getState();
beforeEach(async () => {
  useViewerStore.setState(initialState, true);
  await seedModelingSession();
  const model = { ...useViewerStore.getState().models.get(MODEL_ID)!, schemaVersion: 'IFC4' as const };
  useViewerStore.setState({ models: new Map([[MODEL_ID, model]]), collabRoomId: null, collabRole: null, modelPlacement: emptyPlacementState() });
  const asset = await appearanceAssets.add(texturedProductPng, { owner: { kind: 'draft', id: 'target-test' } });
  useViewerStore.setState({ appearanceReferences: new Map([['drawing', {
    id: 'drawing', sourceId: 'image', assetId: asset.id, frameKey: placementFrameKey(useViewerStore.getState()),
    cornersIfcWorld: [[2, 4, 3], [4, 4, 3], [4, 3, 3], [2, 3, 3]], visible: true, locked: false, opacity: 1,
  }]]) });
});
afterEach(() => {
  modelAppearanceAssets.clear();
  appearanceAssets.clear();
  useViewerStore.setState(initialState, true);
});

function placeTarget(angle: number): void {
  useViewerStore.setState({ modelPlacement: { ...emptyPlacementState(), placements: new Map([[MODEL_ID, {
    translation: [10, 20, 2], rotation: { angle, pivot: [1, 2, 0] }, locked: false,
  }]]) } });
}

test('saving a reference rejects a rotated target before allocating IFC rows or invoking the planner', async () => {
  placeTarget(Math.PI / 2);
  const view = useViewerStore.getState().mutationViews.get(MODEL_ID)!;
  const allocation = view.peekNextExpressId();
  const renderer = new Renderer(document.createElement('canvas'));
  const planner = createAppearancePlanner();
  let planned = false;
  planner.annotationPlan = async () => { planned = true; throw new Error('unexpected annotation planning'); };
  try {
    await assert.rejects(createAnnotationFromReference(MODEL_ID, STOREY, 'drawing', renderer, { planner }), /rotated model.*unrotated model/);
    assert.equal(planned, false);
    assert.equal(view.peekNextExpressId(), allocation);
    assert.equal(view.getNewEntities().length, 0);
    assert.equal(useViewerStore.getState().undoStacks.get(MODEL_ID)?.length ?? 0, 0);
  } finally { planner.dispose(); renderer.destroy(); }
});

test('saving a reference to an unrotated translated target still prepares the correct source frame', async () => {
  placeTarget(0);
  const renderer = new Renderer(document.createElement('canvas'));
  const planner = createAppearancePlanner();
  const stopped = new Error('stop after inspecting the real prepared annotation request');
  let planned = false;
  planner.annotationPlan = async (bytes, request) => {
    planned = true;
    assert.ok(bytes.byteLength > 0);
    assert.equal(request.containerId, STOREY);
    assert.deepEqual(request.frame.origin, [-8, -17, 1]);
    assert.deepEqual(request.frame.axisU, [1, 0, 0]);
    assert.deepEqual(request.frame.axisV, [0, 1, 0]);
    throw stopped;
  };
  try {
    await assert.rejects(createAnnotationFromReference(MODEL_ID, STOREY, 'drawing', renderer, { planner }), error => error === stopped);
    assert.equal(planned, true, 'the supported translation path reaches native planning');
    assert.equal(useViewerStore.getState().mutationViews.get(MODEL_ID)?.getNewEntities().length, 0);
  } finally { planner.dispose(); renderer.destroy(); }
});

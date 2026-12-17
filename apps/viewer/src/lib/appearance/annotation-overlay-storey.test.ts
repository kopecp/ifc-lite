/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import '@/test/setup-dom.js';
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { addStoreyInStore } from '@ifc-lite/create';
import { IfcParser } from '@ifc-lite/parser';
import { StoreEditor } from '@ifc-lite/mutations';
import { StepExporter } from '@ifc-lite/export';
import { Renderer, federationRegistry } from '@ifc-lite/renderer';
import type { MeshData } from '@ifc-lite/geometry';
import { useViewerStore } from '@/store';
import { seedModelingSession, MODEL_ID } from '@/test/modeling-session-fixture';
import { fixtureModel } from '@/test/store-fixture';
import { texturedProductSource, texturedProductPng } from '@/test/textured-product-fixture';
import { emptyPlacementState } from '@/lib/model-placement/state';
import { placementFrameKey } from '@/lib/model-placement/persistence';
import { effectiveSpatialProject } from '@/components/viewer/hierarchy/effectiveStoreyNodes';
import { findSpatialNode } from '@/utils/spatialNode';
import { createAnnotationFromReference } from './create-annotation';
import { createAppearancePlanner } from './planner-worker-client';
import type { AnnotationPlanePlan } from './planner-types';
import { appearanceAssets, modelAppearanceAssets } from './model-assets';
import { prepareAppearanceSerialization } from './serialization';

const initialState = useViewerStore.getState();
afterEach(() => {
  useViewerStore.getState().clearAllMutations();
  modelAppearanceAssets.clear(); appearanceAssets.clear(); federationRegistry.clear();
  useViewerStore.setState(initialState, true);
});

for (const federated of [false, true]) test(`reference saved on an overlay storey survives native IFC export and undo/redo with ${federated ? 'federated' : 'single'} ownership`, async t => {
  let wasm: Buffer;
  try { wasm = await readFile(new URL('../../../../../packages/wasm/pkg/ifc-lite_bg.wasm', import.meta.url)); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    t.skip('Build WASM with pnpm build:wasm'); return;
  }
  const { default: init, IfcAPI } = await import('@ifc-lite/wasm');
  await init({ module_or_path: wasm });
  const api = new IfcAPI();
  const oldDecode = globalThis.createImageBitmap;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  const renderer = new Renderer(document.createElement('canvas'));
  const planner = createAppearancePlanner();
  try {
    useViewerStore.setState(initialState, true);
    const view = await seedModelingSession({ step: new TextDecoder().decode(texturedProductSource) });
    const loaded = useViewerStore.getState().models.get(MODEL_ID)!;
    federationRegistry.clear();
    const peerOffset = federated ? federationRegistry.registerModel('peer', 100) : 0;
    const model = { ...loaded, schemaVersion: 'IFC4' as const, idOffset: federationRegistry.registerModel(MODEL_ID, loaded.maxExpressId) };
    useViewerStore.setState({
      models: new Map([...(federated ? [['peer', fixtureModel('peer', { idOffset: peerOffset })] as const] : []), [MODEL_ID, model]]),
      collabRoomId: null, collabRole: null, modelPlacement: emptyPlacementState(),
    });
    const data = model.ifcDataStore!, hierarchy = data.spatialHierarchy!;
    const editor = new StoreEditor(data, view);
    const { storeyId } = addStoreyInStore(data, editor, { Name: 'Added floor', Elevation: 3, referenceStoreyId: 40 });
    assert.equal(hierarchy.getPath(storeyId).length, 0, 'the destination exists only in live IFC rows');
    const asset = await appearanceAssets.add(texturedProductPng, { owner: { kind: 'draft', id: 'overlay-test' } });
    useViewerStore.setState({ appearanceReferences: new Map([['drawing', {
      id: 'drawing', sourceId: 'image', assetId: asset.id, frameKey: placementFrameKey(useViewerStore.getState()),
      cornersIfcWorld: [[2, 4, 3], [4, 4, 3], [4, 3, 3], [2, 3, 3]], visible: true, locked: false, opacity: 1,
    }]]) });

    // Substitute GPU transport only. Source preparation, native planning,
    // mutation allocation, history and portable IFC export remain real.
    const meshes = new Map<number, readonly MeshData[]>();
    t.mock.method(renderer, 'prepareAuthoredOwner', (parts: readonly MeshData[]) => ({
      commit() { meshes.set(parts[0].expressId, parts); }, dispose() {},
    }));
    t.mock.method(renderer.getScene(), 'getMeshDataPieces', (id: number) => {
      const parts = meshes.get(id); return parts ? [...parts] : undefined;
    });
    t.mock.method(renderer.getScene(), 'removeMeshesForEntities', (ids: Iterable<number>) => {
      let removed = 0;
      for (const id of ids) if (meshes.delete(id)) removed++;
      return removed;
    });
    planner.annotationPlan = async (bytes, request) => {
      assert.equal(request.containerId, storeyId);
      return JSON.parse(new TextDecoder().decode(api.planAnnotationPlane(bytes, JSON.stringify(request)))) as AnnotationPlanePlan;
    };
    const made = await createAnnotationFromReference(MODEL_ID, storeyId, 'drawing', renderer, { planner });
    const liveFloor = () => findSpatialNode(effectiveSpatialProject(data, view)!, storeyId)!;
    assert.ok(liveFloor().elements.includes(made.expressId));
    assert.ok(hierarchy.byStorey.get(storeyId)?.includes(made.expressId));
    assert.equal(hierarchy.elementToStorey.get(made.expressId), storeyId);
    assert.equal(hierarchy.elementToContainer?.get(made.expressId), storeyId);
    assert.deepEqual(useViewerStore.getState().resolveGlobalIdFromModels(made.globalId), { modelId: MODEL_ID, expressId: made.expressId });
    assert.equal(meshes.size, 1);
    assert.equal(hierarchy.getPath(storeyId).length, 0, 'saving does not insert a derived floor into the parsed tree');

    const serialized = prepareAppearanceSerialization(MODEL_ID, data, view);
    const exported = await new StepExporter(data, serialized.view).exportAsync({ schema: 'IFC4', applyMutations: true, includeGeometry: true });
    const bytes = typeof exported.content === 'string' ? new TextEncoder().encode(exported.content) : exported.content;
    const reopened = await new IfcParser().parseColumnar(bytes.slice().buffer);
    assert.equal(reopened.entities.getTypeName(made.expressId), 'IfcAnnotation');
    assert.equal(reopened.spatialHierarchy?.elementToStorey.get(made.expressId), storeyId);
    assert.equal(reopened.spatialHierarchy?.getPath(made.expressId).at(-1)?.expressId, storeyId);
    assert.deepEqual([...serialized.resources.exportResources().resources.values()][0], texturedProductPng);

    useViewerStore.getState().undo(MODEL_ID);
    assert.equal(view.getNewEntity(made.expressId), null);
    assert.ok(view.getNewEntity(storeyId), 'undo removes the annotation, not its pre-existing floor');
    assert.ok(!liveFloor().elements.includes(made.expressId));
    assert.ok(!hierarchy.byStorey.get(storeyId)?.includes(made.expressId));
    assert.equal(hierarchy.elementToContainer?.has(made.expressId), false);
    assert.equal(hierarchy.elementToStorey.has(made.expressId), false);
    assert.equal(meshes.size, 0);
    useViewerStore.getState().redo(MODEL_ID);
    assert.ok(liveFloor().elements.includes(made.expressId));
    assert.ok(hierarchy.byStorey.get(storeyId)?.includes(made.expressId));
    assert.equal(hierarchy.elementToStorey.get(made.expressId), storeyId);
    assert.equal(meshes.size, 1);
  } finally { planner.dispose(); renderer.destroy(); api.free(); globalThis.createImageBitmap = oldDecode; }
});

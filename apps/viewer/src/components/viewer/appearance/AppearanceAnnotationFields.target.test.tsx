/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import '@/test/setup-dom.js';
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { useViewerStore } from '@/store';
import { cleanup, render } from '@/test/render';
import { seedModelingSession, MODEL_ID, STOREY, UPPER_STOREY } from '@/test/modeling-session-fixture';
import { emptyPlacementState } from '@/lib/model-placement/state';
import { AppearanceAnnotationFields } from './AppearanceAnnotationFields';
import { commitStoreyOp } from '@/store/slices/mutation-storey';
import { settle } from '@/test/render';

const initialState = useViewerStore.getState();
const OTHER_MODEL = 'other';

beforeEach(async () => {
  useViewerStore.setState(initialState, true);
  await seedModelingSession();
  const model = { ...useViewerStore.getState().models.get(MODEL_ID)!, schemaVersion: 'IFC4' as const };
  useViewerStore.setState({
    models: new Map([[MODEL_ID, model], [OTHER_MODEL, { ...model, id: OTHER_MODEL, name: 'Other model', idOffset: 1_000_000 }]]),
    activeModelId: OTHER_MODEL, activeStorey: { modelId: OTHER_MODEL, expressId: STOREY },
    collabRoomId: null, collabRole: null, modelPlacement: emptyPlacementState(),
  });
});
afterEach(() => {
  cleanup();
  useViewerStore.getState().exitModelWorkspace();
  useViewerStore.setState(initialState, true);
});

function field(ui: HTMLElement, label: string): HTMLSelectElement {
  const element = ui.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
  assert.ok(element);
  return element;
}
function choose(element: HTMLSelectElement, value: string): void {
  act(() => {
    element.value = value;
    element.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
}

test('Save into model starts on the modeling session floor and preserves explicit destination changes', () => {
  useViewerStore.getState().enterModelWorkspace({ modelId: MODEL_ID, storeyId: UPPER_STOREY });
  const ui = render(<AppearanceAnnotationFields referenceId="floor-pdf" name="Floor plan" disabled={false} />);
  const model = field(ui, 'Annotation model'), container = field(ui, 'Annotation container');
  assert.equal(model.value, MODEL_ID, 'the modeling session wins over the active federation model');
  assert.equal(container.value, String(UPPER_STOREY), 'the active session floor wins over the unrelated active storey');

  choose(model, OTHER_MODEL);
  choose(container, String(UPPER_STOREY));
  act(() => { useViewerStore.getState().setSessionStorey(STOREY); });
  assert.equal(model.value, OTHER_MODEL, 'the user can intentionally save into another model');
  assert.equal(container.value, String(UPPER_STOREY), 'later session changes never overwrite a chosen container');
});

test('Save into model without an authoring session keeps the existing active model and storey defaults', () => {
  const ui = render(<AppearanceAnnotationFields referenceId="existing-pdf" name="Existing plan" disabled={false} />);
  assert.equal(field(ui, 'Annotation model').value, OTHER_MODEL);
  assert.equal(field(ui, 'Annotation container').value, String(STOREY));
});

test('Save into model lists live added storeys, renames and undo without changing the parsed tree', async () => {
  useViewerStore.getState().enterModelWorkspace({ modelId: MODEL_ID, storeyId: UPPER_STOREY });
  const added = commitStoreyOp(useViewerStore, MODEL_ID, {
    kind: 'add', params: { Name: 'New floor', Elevation: 6, referenceStoreyId: UPPER_STOREY },
  });
  assert.ok(added.ok && added.storeyId !== null);
  const addedId = added.storeyId;
  useViewerStore.getState().setSessionStorey(addedId);
  const hierarchy = useViewerStore.getState().models.get(MODEL_ID)!.ifcDataStore!.spatialHierarchy!;
  assert.equal(hierarchy.getPath(addedId).length, 0, 'the new level has no parsed node');
  const ui = render(<AppearanceAnnotationFields referenceId="new-floor-pdf" name="New floor plan" disabled={false} />);
  const container = field(ui, 'Annotation container');
  assert.equal(container.value, String(addedId));
  assert.equal(container.selectedOptions[0].textContent, 'New floor');
  act(() => {
    const renamed = commitStoreyOp(useViewerStore, MODEL_ID, { kind: 'rename', storeyId: addedId, Name: 'Roof level' });
    assert.ok(renamed.ok);
  });
  await settle();
  assert.equal(container.selectedOptions[0].textContent, 'Roof level');
  act(() => { useViewerStore.getState().undo(MODEL_ID); });
  await settle();
  assert.equal(container.selectedOptions[0].textContent, 'New floor');
  act(() => { useViewerStore.getState().undo(MODEL_ID); });
  await settle();
  assert.ok(![...container.options].some(option => option.value === String(addedId)), 'undone levels are no longer writable destinations');
  assert.equal(hierarchy.getPath(addedId).length, 0, 'UI choices never write derived nodes into the parsed tree');
});

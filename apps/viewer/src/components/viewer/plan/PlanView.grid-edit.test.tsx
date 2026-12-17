/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import '@/test/setup-dom.js';
import { installLayout } from '@/test/dom-layout.js';
installLayout();
import assert from 'node:assert/strict';
import { afterEach, it } from 'node:test';
import { act } from 'react';
import { useViewerStore } from '@/store';
import { toGlobalIdFromModels } from '@/store/globalId';
import { fixture, MODEL, STOREY } from '@/test/bonsai-plan-grid-fixture';
import { cleanup, click, press, type, advance } from '@/test/render';
import '@/lib/commands/modeling/builtin';
import { getCommandRuntime } from '@/lib/commands/modeling/runtime';
import { setRequestRemesh } from '@/lib/commands/modeling/transaction';
import { storeyGridAxes } from '@/lib/snap/sources/ifc-grid-store';
import { resolveEnglish } from '@/i18n/registry';

const rounded = (values: readonly number[]) => values.map(value => +value.toFixed(5));
function pointer(target: EventTarget, name: string, x: number, y: number, init: PointerEventInit = {}) {
  act(() => target.dispatchEvent(new window.PointerEvent(name, {
    bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: name === 'pointerup' ? 0 : 1, pointerId: 1, ...init,
  })));
}
function clickPlan(svg: Element, x: number, y: number, init: PointerEventInit = {}) {
  pointer(svg, 'pointerdown', x, y, init); pointer(svg, 'pointerup', x, y, init);
}
function gridLine(ui: Element) {
  const line = ui.querySelector('[data-plan-layer="design-grids"] line');
  assert.ok(line);
  const x = Number(line.getAttribute('x1')), y = Number(line.getAttribute('y1'));
  const axis = axes().find(item => item.axisId === Number(line.parentElement?.getAttribute('data-plan-grid-axis')));
  assert.ok(axis);
  const metres = Math.hypot(axis.b[0] - axis.a[0], axis.b[1] - axis.a[1]);
  const scale = Math.hypot(Number(line.getAttribute('x2')) - x, Number(line.getAttribute('y2')) - y) / metres;
  return { x, y, scale };
}
const axes = () => {
  const state = useViewerStore.getState();
  return storeyGridAxes(state.models.get(MODEL)!.ifcDataStore!, state.mutationViews.get(MODEL)!, STOREY);
};

afterEach(() => { cleanup(); useViewerStore.getState().exitModelWorkspace(); });

for (const count of [1, 2] as const) it(`editing a placed grid bay moves one axis in native units with Undo, Redo and IFC export (${count} models)`, async () => {
  const { ui, made } = await fixture(count, { millimetres: true, rotatedStorey: true });
  act(() => useViewerStore.getState().setSelectedEntityId(toGlobalIdFromModels(useViewerStore.getState().models, MODEL, made.expressId)));
  const before = axes();
  const button = ui.querySelector('[data-plan-grid-dimension="U"] button');
  assert.ok(button);
  assert.match(button.getAttribute('aria-label')!, /keeping .* fixed/);
  click(button);
  const input = ui.querySelector<HTMLInputElement>('[data-plan-grid-dimension="U"] input')!;
  type(input, '3,5'); press(input, 'Enter');
  await advance(100);
  assert.equal(ui.querySelector('[role="alert"]')?.textContent ?? '', '');
  const after = axes(), changed = after.filter((axis, index) => JSON.stringify(axis) !== JSON.stringify(before[index]));
  assert.equal(changed.length, 1, 'one axis changes; its neighbour and all other axes remain fixed');
  assert.deepEqual(after.map(axis => axis.axisId), before.map(axis => axis.axisId));
  assert.ok([...ui.querySelectorAll('[data-plan-grid-dimension="U"] title')].some(node => /3[.,]5 m/.test(node.textContent ?? '')));
  const state = useViewerStore.getState();
  act(() => state.undo(MODEL)); assert.deepEqual(axes(), before);
  act(() => state.redo(MODEL)); assert.deepEqual(axes(), after);
  const { StepExporter } = await import('@ifc-lite/export');
  const { IfcParser } = await import('@ifc-lite/parser');
  const { extractGridAxesForStorey } = await import('@ifc-lite/create');
  const exported = new StepExporter(state.models.get(MODEL)!.ifcDataStore!, state.mutationViews.get(MODEL)).export({ schema: 'IFC4' });
  const parsed = await new IfcParser().parseColumnar(exported.content.slice().buffer, { disableWorkerScan: true });
  const reloaded = extractGridAxesForStorey(parsed, STOREY).axes;
  assert.deepEqual(reloaded.map(axis => rounded([...axis.a, ...axis.b])), after.map(axis => rounded([...axis.a, ...axis.b])));
});

it('placed grid bay refuses dependent columns without recording edits', async () => {
  const { ui, made } = await fixture(1);
  act(() => useViewerStore.getState().setSelectedEntityId(made.expressId));
  const { addColumnOnGridToStore, resolveSpatialAnchor } = await import('@ifc-lite/create');
  const { modelEditTarget, recordModellingEdit } = await import('@/store/slices/mutation-modelling-records');
  const target = modelEditTarget(useViewerStore.getState(), MODEL)!;
  act(() => recordModellingEdit(useViewerStore, MODEL, (_methods, draft) => addColumnOnGridToStore(draft, target.dataStore,
    resolveSpatialAnchor(target.dataStore, STOREY, draft.getMutationView()),
    { Position: [100, 200, 0], Width: 0.3, Depth: 0.3, Height: 3 },
    { GridId: made.expressId, IntersectingAxes: [made.build.uAxisIds[0], made.build.vAxisIds[0]] })));
  const before = axes(), history = useViewerStore.getState().undoStacks.get(MODEL)?.length;
  click(ui.querySelector('[data-plan-grid-dimension="U"] button')!);
  const input = ui.querySelector<HTMLInputElement>('[data-plan-grid-dimension="U"] input')!;
  type(input, '3'); press(input, 'Enter');
  assert.match(ui.querySelector('[role="alert"]')!.textContent!, /dependent elements/);
  assert.deepEqual(axes(), before);
  assert.equal(useViewerStore.getState().undoStacks.get(MODEL)?.length, history);
});

it('placed grid bay refuses imported grids without recording edits', async () => {
  const imported = await fixture(1, { reload: true });
  act(() => useViewerStore.getState().setSelectedEntityId(imported.made.expressId));
  click(imported.ui.querySelector('[data-plan-grid-dimension="U"] button')!);
  const importedInput = imported.ui.querySelector<HTMLInputElement>('[data-plan-grid-dimension="U"] input')!;
  type(importedInput, '3'); press(importedInput, 'Enter');
  assert.match(imported.ui.querySelector('[role="alert"]')!.textContent!, /created in this editing session/);
});

it('grid bay rejects crossing another axis, shared FootPrint curves and a read-only collaboration role atomically', async () => {
  await fixture(1);
  const { addGridIn } = await import('@/store/slices/mutation-curtain-grid');
  const { rectangularGridAxes } = await import('@ifc-lite/create');
  const { designGridDimensions } = await import('./plan-design-grid');
  const { editGridBay } = await import('./plan-grid-bay-edit');
  const { recordModellingEdit } = await import('@/store/slices/mutation-modelling-records');
  const made = addGridIn(useViewerStore, MODEL, STOREY, rectangularGridAxes({ UOffsets: [0, 2, 4], VOffsets: [0, 3] }));
  assert.ok('expressId' in made);
  act(() => useViewerStore.getState().setSelectedEntityId(made.expressId));
  const bay = designGridDimensions(axes().filter(axis => axis.gridId === made.expressId)).find(item => item.family === 'U')!;
  const before = axes();
  let history = useViewerStore.getState().undoStacks.get(MODEL)?.length;
  assert.match(editGridBay(bay, 5)!, /cross its next neighbour/);
  assert.deepEqual(axes(), before);
  assert.equal(useViewerStore.getState().undoStacks.get(MODEL)?.length, history);
  const canEdit = useViewerStore.getState().canCollabEdit;
  try {
    useViewerStore.setState({ canCollabEdit: () => false });
    assert.ok(editGridBay(bay, 1));
    assert.equal(useViewerStore.getState().undoStacks.get(MODEL)?.length, history);
  } finally { useViewerStore.setState({ canCollabEdit: canEdit }); }
  recordModellingEdit(useViewerStore, MODEL, (_methods, draft) => {
    const curve = draft.getNewEntity(bay.toAxisId)!.attributes[1];
    draft.addEntity('IfcGeometricCurveSet', [[curve]]);
  });
  history = useViewerStore.getState().undoStacks.get(MODEL)?.length;
  assert.match(editGridBay(bay, 1)!, /shared with other entities/);
  assert.deepEqual(axes(), before);
  assert.equal(useViewerStore.getState().undoStacks.get(MODEL)?.length, history);
});

for (const count of [1, 2] as const) it(`Plan selects and moves a real grid with ${count} model(s), preserving IFC axes and Undo`, async () => {
  // Regression: Plan previously picked only cut polygons, so the line-only IfcGrid was unreachable.
  const { ui, made } = await fixture(count, { millimetres: true, rotatedStorey: true, reload: count === 2 });
  const restore = setRequestRemesh(() => {});
  try {
    act(() => useViewerStore.setState({ snapEnabled: false, activeTool: 'select' }));
    const svg = ui.querySelector('[data-plan-canvas]')!, drawn = gridLine(ui);
    clickPlan(svg, drawn.x, drawn.y);
    const state = useViewerStore.getState(), globalId = toGlobalIdFromModels(state.models, MODEL, made.expressId);
    assert.equal(state.selectedEntityId, globalId);
    assert.equal(state.selectedEntity?.modelId, MODEL);
    assert.ok(ui.querySelector('[data-plan-grid-selected="true"]'));
    const dimensions = [...ui.querySelectorAll('[data-plan-grid-dimension] title')].map(node => node.textContent);
    assert.ok(dimensions.some(text => text?.includes('6 m')) && dimensions.some(text => text?.includes('4 m')), 'actual perpendicular distances of the rotated grid');
    const handle = ui.querySelector('[data-plan-handle="move"] rect');
    assert.ok(handle, 'a line-only grid gets a move handle without a cut outline');
    const x = Number(handle.getAttribute('x')) + Number(handle.getAttribute('width')) / 2;
    const y = Number(handle.getAttribute('y')) + Number(handle.getAttribute('height')) / 2;
    const before = axes().filter(axis => axis.gridId === made.expressId);
    const depth = state.undoStacks.get(MODEL)?.length ?? 0;
    pointer(svg, 'pointerdown', x, y);
    pointer(svg, 'pointermove', x + 30, y + 20);
    pointer(svg, 'pointermove', x + 60, y + 40);
    pointer(svg, 'pointerup', x + 60, y + 40);
    assert.equal(getCommandRuntime().command, null);
    const after = axes().filter(axis => axis.gridId === made.expressId);
    assert.deepEqual(after.map(axis => axis.axisId), before.map(axis => axis.axisId), 'move retains the actual axes referenced by grid-bound products');
    assert.deepEqual(rounded(after[0].a), rounded([before[0].a[0] + 60 / drawn.scale, before[0].a[1] - 40 / drawn.scale]));
    act(() => state.undo(MODEL));
    assert.equal(useViewerStore.getState().undoStacks.get(MODEL)?.length ?? 0, depth);
    assert.deepEqual(axes().filter(axis => axis.gridId === made.expressId), before);
    act(() => state.redo(MODEL));
    assert.deepEqual(axes().filter(axis => axis.gridId === made.expressId), after);
  } finally { restore(); }
});

it('a clicked Plan bay accepts decimal spacing without placing the grid until the second corner', async () => {
  const { ui, made } = await fixture(1);
  const restore = setRequestRemesh(() => {});
  try {
    const svg = ui.querySelector('[data-plan-canvas]')!, { scale } = gridLine(ui);
    act(() => { useViewerStore.setState({ snapEnabled: false }); useViewerStore.getState().startCommand('grid.place'); });
    clickPlan(svg, 250, 250);
    pointer(svg, 'pointermove', 250 + 10 * scale, 250 - 8 * scale, { buttons: 0 });
    const button = ui.querySelector('[data-plan-grid-dimension="U"] button');
    assert.ok(button, 'the preview provides an inline numeric spacing entry');
    click(button);
    const input = ui.querySelector<HTMLInputElement>('[data-plan-grid-dimension="U"] input');
    assert.ok(input);
    type(input, '0'); press(input, 'Enter');
    assert.equal(input.getAttribute('aria-invalid'), 'true');
    type(input, '2,5'); press(input, 'Enter');
    assert.equal(new Set(axes().map(axis => axis.gridId)).size, 1, 'editing spacing alone does not commit the grid');
    assert.ok(!ui.querySelector('[data-plan-grid-dimension="U"] input'));
    clickPlan(svg, 250 + 10 * scale, 250 - 8 * scale);
    const created = axes().filter(axis => axis.gridId !== made.expressId && axis.family === 'U');
    assert.equal(created.length, 5);
    assert.deepEqual(created.map(axis => +(axis.a[0] - created[0].a[0]).toFixed(5)), [0, 2.5, 5, 7.5, 10]);
  } finally { restore(); }
});

it('fixed Plan grid fields accept spacing, Tab through both extents, and Enter never places a grid', async () => {
  const { ui, made } = await fixture(1);
  const restore = setRequestRemesh(() => {});
  try {
    const svg = ui.querySelector('[data-plan-canvas]')!, { scale } = gridLine(ui);
    act(() => { useViewerStore.setState({ snapEnabled: false }); useViewerStore.getState().startCommand('grid.place'); });
    const fields = ui.querySelector('[data-plan-grid-fields]');
    assert.ok(fields, 'fixed controls are available even before the first corner');
    const first = fields.querySelector('[role="spinbutton"]');
    assert.ok(first);
    assert.equal(first.getAttribute('aria-label'), resolveEnglish('grid.field.spacingU'));
    press(first, 'Enter');
    const edit = (value: string, key: 'Tab' | 'Enter', label: string) => {
      const input = fields.querySelector<HTMLInputElement>('input');
      assert.ok(input);
      assert.equal(input.getAttribute('aria-label'), label);
      type(input, value); press(input, key);
    };
    edit('4', 'Tab', resolveEnglish('grid.field.spacingU'));
    edit('2', 'Tab', resolveEnglish('grid.field.spacingV'));
    edit('10', 'Tab', resolveEnglish('modelingCommand.field.width'));
    edit('6', 'Enter', resolveEnglish('modelingCommand.field.depth'));
    assert.equal(new Set(axes().map(axis => axis.gridId)).size, 1);
    clickPlan(svg, 250, 250);
    pointer(svg, 'pointermove', 250 + 9 * scale, 250 - 5 * scale, { buttons: 0 });
    assert.equal(ui.querySelector('[data-plan-grid-fields]'), fields, 'the controls stay mounted while the corner follows the pointer');
    clickPlan(svg, 250 + 9 * scale, 250 - 5 * scale);
    const created = axes().filter(axis => axis.gridId !== made.expressId);
    const u = created.filter(axis => axis.family === 'U'), v = created.filter(axis => axis.family === 'V');
    assert.deepEqual(u.map(axis => +(axis.a[0] - u[0].a[0]).toFixed(5)), [0, 4, 8, 10]);
    assert.deepEqual(v.map(axis => +(axis.a[1] - v[0].a[1]).toFixed(5)), [0, 2, 4, 6]);
  } finally { restore(); }
});

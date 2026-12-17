/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import '@/test/setup-dom.js';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { act } from 'react';
import { useViewerStore } from '@/store';
import { cleanup, render, click, mouseDown, advance, waitFor } from '@/test/render';
import { seedModelingSession, MODEL_ID, UPPER_STOREY } from '@/test/modeling-session-fixture';
import '@/lib/commands/modeling/builtin';
import { emptyPlacementState } from '@/lib/model-placement/state';
import { resetFeaturesForTest } from '@/lib/features';
import { rasterRecipe } from '@/lib/appearance/pdf/raster-recipe';
import { calibratePdfAppearance, pdfLandmarkAt } from '@/lib/appearance/pdf/calibration';
import { DEFAULT_APPEARANCE_SETTINGS, appearanceMapping } from '@/lib/appearance/settings';
import { StoreyManager } from '../model/storeys/StoreyManager';
import { EngineeringWorkspace } from '../engineering/EngineeringWorkspace';
import { sheetLevels } from '@/lib/sustainability/sheet-levels';
import { closeEngineeringPane, useEngineeringPane } from '@/lib/sustainability/engineering-pane';
import { RibbonToolbar } from './RibbonToolbar';

const initialState = useViewerStore.getState();

function LevelHarness() {
  const open = useViewerStore(s => s.storeyManagerOpen);
  return <><RibbonToolbar />{open && <StoreyManager onBack={() => useViewerStore.getState().setStoreyManagerOpen(false)} />}</>;
}
function button(container: HTMLElement, id: string): HTMLButtonElement {
  const found = container.querySelector<HTMLButtonElement>(`button[data-command-id="${id}"]`);
  assert.ok(found, `missing command ${id}`);
  return found;
}
async function until(ready: () => boolean): Promise<void> {
  await waitFor(ready, 'the requested UI operation completed');
}
// Enter through an existing production component so the revert oracle reaches
// assertions when the new tabs are removed, rather than failing to import them.
async function openTab(container: HTMLElement, label: 'Sustainability' | 'CFD'): Promise<void> {
  const tab = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
    .find(candidate => candidate.textContent?.trim() === label);
  assert.ok(tab, `${label} is available in the ribbon`);
  mouseDown(tab);
  click(tab);
  const guideId = label === 'Sustainability' ? 'sustainability:workflow' : 'cfd:workflow';
  await waitFor(() => container.querySelector(`[role="tabpanel"] [data-command-id="${guideId}"]`) !== null,
    `${label} commands finish loading`);
  assert.equal(tab.getAttribute('aria-selected'), 'true');
}

beforeEach(async () => {
  resetFeaturesForTest();
  useViewerStore.setState(initialState, true);
  await seedModelingSession();
  useViewerStore.setState({ loading: false, collabRole: null, collabRoomId: null,
    modelPlacement: emptyPlacementState(), selectedEntityId: null, selectedEntityIds: new Set(),
    appearanceReferenceEntry: null, storeyManagerOpen: false,
    ribbonTab: 'home', ribbonCollapsed: false, ribbonContextualTabs: false });
});
afterEach(() => {
  cleanup();
  closeEngineeringPane();
  useViewerStore.getState().exitModelWorkspace();
  useViewerStore.setState(initialState, true);
  resetFeaturesForTest();
});

describe('Sustainability manual workflow', () => {
  // Invariant: shortcuts reach existing commands against a real parsed IFC store.
  it('opens the actual level manager and launches the grid command on the selected storey', async () => {
    useViewerStore.setState({ editEnabled: false });
    const ui = render(<LevelHarness />);
    await openTab(ui, 'Sustainability');
    click(button(ui, 'model:levels'));
    await until(() => ui.querySelectorAll('input[data-storey-field="name"]').length === 2);
    assert.ok(ui.querySelector('[data-storey-manager]'), 'the level manager is mounted');
    assert.deepEqual(Array.from(ui.querySelectorAll<HTMLInputElement>('input[data-storey-field="name"]'), field => field.value), ['L1', 'L0']);
    assert.equal(useViewerStore.getState().session?.modelId, MODEL_ID);
    act(() => { useViewerStore.getState().enterModelWorkspace({ modelId: MODEL_ID, storeyId: UPPER_STOREY }); });
    click(button(ui, 'tool:grid'));
    await advance(30);
    assert.equal(useViewerStore.getState().session?.activeCommandId, 'grid.place');
    assert.equal(useViewerStore.getState().session?.storeyId, UPPER_STOREY);
  });

  for (const unit of ['metre', 'millimetre'] as const) {
    it(`opens calibrated PDF placement at the active floor in metres for a ${unit} IFC`, async () => {
      await seedModelingSession({ unit, storeyOffset: [8, -5] });
      useViewerStore.getState().enterModelWorkspace({ modelId: MODEL_ID, storeyId: UPPER_STOREY });
      const ui = render(<RibbonToolbar />);
      await openTab(ui, 'Sustainability');
      click(button(ui, 'model:pdf-reference'));
      await until(() => useEngineeringPane.getState().pane?.kind === 'sheets');
      const state = useViewerStore.getState();
      assert.notEqual(state.modelLayout, '3d');
      assert.equal(state.sidebarActivePanel, 'model');
      assert.equal(state.sidebarMode, 'expanded');
      assert.equal(state.session?.storeyId, UPPER_STOREY);
      const level = sheetLevels(state).find(item => item.storeyId === state.session?.storeyId);
      assert.deepEqual(level?.settings, {
        ...DEFAULT_APPEARANCE_SETTINGS,
        kind: 'planar', plane: 'xy', offsetU: 8, offsetV: -5, offsetW: 3,
        rotationDegrees: 0, repeatS: false, repeatT: false,
      }, 'the reference lies on the 3m floor, independent of source units');
    });
  }

  it('places a two-point calibration of a real rotated PDF at the upper floor with native WASM', async t => {
    const root = new URL('../../../../../../', import.meta.url);
    let binary: Buffer;
    try { binary = await readFile(new URL('packages/wasm/pkg/ifc-lite_bg.wasm', root)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      t.skip('Run pnpm build:wasm for native PDF calibration');
      return;
    }
    const { default: init } = await import('@ifc-lite/wasm');
    await init({ module_or_path: binary });
    await seedModelingSession({ unit: 'millimetre', storeyOffset: [8, -5] });
    useViewerStore.getState().enterModelWorkspace({ modelId: MODEL_ID, storeyId: UPPER_STOREY });
    useViewerStore.getState().setWorkplane({ kind: 'storey', storeyId: UPPER_STOREY, offset: 2.8 });
    const ui = render(<RibbonToolbar />);
    await openTab(ui, 'Sustainability');
    click(button(ui, 'model:pdf-reference'));
    await until(() => useEngineeringPane.getState().pane?.kind === 'sheets');
    const current = useViewerStore.getState();
    const level = sheetLevels(current).find(item => item.storeyId === current.session?.storeyId);
    assert.ok(level);
    const mapping = appearanceMapping(level.settings);
    assert.ok(mapping.kind === 'planar');
    const data = await readFile(new URL('tests/fixtures/appearance/pdf-fidelity-report/control-transforms-accepted.pdf', root));
    const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = pdf.getDocument({ data: new Uint8Array(data), disableFontFace: true, useSystemFonts: false });
    try {
      const page = await (await task.promise).getPage(1);
      for (const dpi of [72, 144]) {
        const recipe = rasterRecipe(page, { pageNumber: 1, rotation: 0, dpi });
        const { rasterCorners } = await calibratePdfAppearance(recipe, {
          sourcePoints: [pdfLandmarkAt(recipe, [0, 0]), pdfLandmarkAt(recipe, [1, 0])], distanceMetres: 12,
        }, { worldAnchor: mapping.origin, worldDirection: mapping.axisU, planeNormal: [0, 0, 1] });
        assert.deepEqual(rasterCorners[0], [8, -5, 3], 'A at storey origin, regardless of tool height');
        assert.deepEqual(rasterCorners[1], [20, -5, 3], 'B at a known 12 m along the storey X axis');
        assert.ok(rasterCorners.every(p => p[2] === 3));
      }
    } finally { await task.destroy(); }
  });

  it('keeps authoring blocked for a collaboration viewer and explains PDF room limitations', async () => {
    useViewerStore.setState({ collabRole: 'viewer', collabRoomId: 'room' });
    const ui = render(<RibbonToolbar />);
    await openTab(ui, 'Sustainability');
    for (const id of ['model:levels', 'tool:grid', 'tool:wall', 'tool:room', 'model:pdf-reference', 'model:detect-walls']) {
      assert.equal(button(ui, id).getAttribute('aria-disabled'), 'true');
      click(button(ui, id));
    }
    await advance(30);
    assert.equal(useViewerStore.getState().session, null);
    assert.equal(useViewerStore.getState().appearanceReferenceEntry, null);
    act(() => { useViewerStore.setState({ collabRole: 'editor' }); });
    assert.equal(button(ui, 'model:pdf-reference').getAttribute('aria-disabled'), 'true');
    assert.notEqual(button(ui, 'model:levels').getAttribute('aria-disabled'), 'true');
  });

  it('guides users to place a calibrated drawing before trying wall detection', async () => {
    const { PlanView } = await import('../plan/PlanView');
    const { closeWallReview } = await import('@/lib/sustainability/wall-review-workspace');
    const ui = render(<><RibbonToolbar /><PlanView layout="plan" /></>);
    await openTab(ui, 'Sustainability');
    click(button(ui, 'model:detect-walls'));
    await until(() => Boolean(ui.querySelector('[data-wall-review]')?.textContent?.includes('Place reference')));
    assert.equal(document.querySelectorAll('[role="dialog"]').length, 0);
    assert.equal(useViewerStore.getState().session?.modelId, MODEL_ID);
    act(() => closeWallReview());
  });

  it('describes the wall review and the separate PDF embedding step', async () => {
    const ui = render(<EngineeringWorkspace><RibbonToolbar /></EngineeringWorkspace>);
    await openTab(ui, 'Sustainability');
    click(button(ui, 'sustainability:workflow'));
    assert.equal(document.querySelectorAll('[role="dialog"]').length, 0);
    const dialog = ui.querySelector('[data-engineering-pane]');
    assert.ok(dialog);
    assert.match(dialog.textContent ?? '', /Detect walls/);
    assert.match(dialog.textContent ?? '', /dashed axes/);
    assert.match(dialog.textContent ?? '', /Save into model/);
    assert.match(dialog.textContent ?? '', /IFCZIP/);
  });

  it('omits model tools when the embedding host disables model editing', async () => {
    resetFeaturesForTest({ default: 'all', disable: ['edit.model'] });
    const ui = render(<RibbonToolbar />);
    await openTab(ui, 'Sustainability');
    assert.equal(ui.querySelector('[data-command-id="model:levels"]'), null);
    assert.equal(ui.querySelector('[data-command-id="tool:wall"]'), null);
    assert.equal(ui.querySelector('[data-command-id="model:pdf-reference"]'), null);
    assert.equal(ui.querySelector('[data-command-id="model:detect-walls"]'), null);
    assert.ok(button(ui, 'sustainability:workflow'));
  });
});

describe('CFD source preparation', () => {
  it('opens the real hierarchy and distinguishes source export from the CFD shell preview', async () => {
    useViewerStore.getState().setLeftPanelCollapsed(true);
    const ui = render(<EngineeringWorkspace><RibbonToolbar /></EngineeringWorkspace>);
    await openTab(ui, 'CFD');
    click(button(ui, 'panel:tree'));
    assert.equal(useViewerStore.getState().leftPanelCollapsed, false);
    assert.ok(button(ui, 'cfd:shell'));
    assert.ok(ui.querySelector('[data-export-command="glb"]'));
    click(button(ui, 'cfd:workflow'));
    assert.equal(document.querySelectorAll('[role="dialog"]').length, 0);
    const dialog = ui.querySelector('[data-engineering-pane]');
    assert.ok(dialog);
    assert.match(dialog.textContent ?? '', /do not produce a sealed CFD envelope/);
  });
});

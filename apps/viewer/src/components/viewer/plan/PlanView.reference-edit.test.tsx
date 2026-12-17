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
import { seedModelingSession, MODEL_ID, UPPER_STOREY } from '@/test/modeling-session-fixture';
import { cleanup, render, settle, waitFor } from '@/test/render';
import { texturedProductPng } from '@/test/textured-product-fixture';
import { appearanceAssets } from '@/lib/appearance/model-assets';
import { placementFrameKey } from '@/lib/model-placement/persistence';
import { ownReference } from '@/lib/appearance/references/types';
import '@/lib/commands/modeling/builtin';
import { PlanView } from './PlanView';

it('keeps the rotation grip inside the fitted viewport without changing its direction', async () => {
  const { rotationHandle } = await import('./plan-reference-edit');
  const size = { width: 900, height: 900 };
  // A portrait scan fills the viewport except for 27 px on either side.
  assert.deepEqual(rotationHandle([450, 450], [450, 27], size), [450, 18]);
  assert.deepEqual(rotationHandle([450, 450], [870, 450], size), [882, 450]);
  assert.deepEqual(rotationHandle([450, 450], [450, 100], size), [450, 70]);
  const [x, y] = rotationHandle([450, 450], [1000, 1000], size);
  assert.ok(Math.abs(x - y) < 1e-8 && x <= 883 && x >= 881);
});

afterEach(async () => {
  cleanup();
  const { useSheetWorkspace } = await import('@/lib/sustainability/sheet-workspace');
  const { useEngineeringPane } = await import('@/lib/sustainability/engineering-pane');
  useSheetWorkspace.setState({ referenceId: null, preview: null, transform: null, picking: null, points: [null, null] });
  useEngineeringPane.setState({ pane: null });
  useViewerStore.getState().exitModelWorkspace();
  useViewerStore.setState({ appearanceReferences: new Map(), selectedAppearanceReferenceId: null });
  appearanceAssets.clear();
});

it('Plan clicks select a sheet, drag previews preserve camera and canonical corners, and A/B picking uses the rotated quad', async t => {
  const { useSheetWorkspace } = await import('@/lib/sustainability/sheet-workspace');
  const { useEngineeringPane } = await import('@/lib/sustainability/engineering-pane');
  const { transformReference } = await import('./plan-reference-edit');
  await seedModelingSession({ unit: 'millimetre', storeyOffset: [8, -5] });
  useViewerStore.getState().enterModelWorkspace({ modelId: MODEL_ID, storeyId: UPPER_STOREY });
  const asset = await appearanceAssets.add(texturedProductPng, { owner: { kind: 'source', id: 'floor' }, mimeType: 'image/png' });
  t.mock.method(appearanceAssets, 'decode', async () => ({ width: 1, height: 1, close() {} }));
  t.mock.method(window.HTMLCanvasElement.prototype, 'getContext', () => ({
    save() {}, restore() {}, setTransform() {}, scale() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, clip() {}, clearRect() {}, transform() {}, drawImage() {},
  }));
  const sheet = ownReference({ id: 'sheet', sourceId: 'floor', assetId: asset.id, frameKey: placementFrameKey(useViewerStore.getState()),
    visible: true, locked: false, opacity: 1, storey: { modelId: MODEL_ID, storeyId: UPPER_STOREY },
    cornersIfcWorld: [[40, 30, 3], [40, 50, 3], [50, 50, 3], [50, 30, 3]],
    calibration: { rasterToSource: [1, 0, 0, 1, 0, 0], rasterSize: [1, 1], sourcePoints: [[0, 0], [1, 0]],
      distanceMetres: 20, worldAnchor: [40, 30, 3], worldDirection: [0, 1, 0], planeNormal: [0, 0, 1] } });
  useViewerStore.setState({ appearanceReferences: new Map([[sheet.id, sheet]]) });
  const ui = render(<PlanView layout="plan" />);
  await waitFor(() => !!ui.querySelector('[data-plan-reference-id="sheet"]'), 'placed sheet has a projected outline');
  const polygon = () => ui.querySelector('[data-plan-reference-id="sheet"]')!;
  const coordinates = () => polygon().getAttribute('points')!.split(' ').map(value => value.split(',').map(Number));
  const initial = coordinates();
  const x = initial.reduce((sum, p) => sum + p[0], 0) / 4, y = initial.reduce((sum, p) => sum + p[1], 0) / 4;
  const svg = ui.querySelector('[data-plan-canvas]')!;
  const pointer = (target: Element, type: string, clientX: number, clientY: number, buttons = 1) => act(() => {
    target.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, button: 0, buttons, clientX, clientY }));
  });
  pointer(svg, 'pointerdown', x, y); pointer(svg, 'pointerup', x, y, 0);
  assert.equal(useViewerStore.getState().selectedAppearanceReferenceId, sheet.id);
  assert.deepEqual(useEngineeringPane.getState().pane, { kind: 'sheets', mode: 'edit', id: sheet.id });
  act(() => useSheetWorkspace.setState({ referenceId: sheet.id, preview: sheet, transform: { x: 40, y: 30, rotation: 90 },
    // The owner synchronously accepts form values, but calibration is deliberately delayed.
    onTransform: transform => useSheetWorkspace.setState({ transform }),
    onPick: point => useSheetWorkspace.setState({ points: [point, null], picking: 'b' }),
    onCancelPick: () => useSheetWorkspace.setState({ picking: null }),
  }));
  const handle = ui.querySelector('[data-plan-reference-handle="move"]')!;
  const group = ui.querySelector('[data-plan-layer="reference-edit"]')!;
  pointer(handle, 'pointerdown', x, y);
  pointer(group, 'pointermove', x + 24, y - 16);
  pointer(group, 'pointerup', x + 24, y - 16, 0);
  const moved = coordinates();
  assert.ok(Math.abs(moved[0][0] - initial[0][0] - 24) < 1e-8, 'preview moves exactly 24 screen px without refitting');
  assert.ok(Math.abs(moved[0][1] - initial[0][1] + 16) < 1e-8);
  assert.deepEqual(useViewerStore.getState().appearanceReferences.get(sheet.id)?.cornersIfcWorld, sheet.cornersIfcWorld, 'draft gesture does not publish');
  const rotate = ui.querySelector('[data-plan-reference-handle="rotate"]')!;
  const [rx, ry] = rotate.getAttribute('transform')!.slice(10, -1).split(' ').map(Number);
  pointer(rotate, 'pointerdown', rx, ry);
  pointer(group, 'pointermove', moved[0][0] - (ry - moved[0][1]), moved[0][1] + (rx - moved[0][0]));
  assert.ok(Math.abs(useSheetWorkspace.getState().transform!.rotation) < 1e-8, 'clockwise screen turn becomes -90 degrees in IFC');
  const rotated = coordinates();
  assert.ok(rotated[0].every((n, i) => Math.abs(n - moved[0][i]) < 1e-8), 'calibration A is the rotation pivot');
  act(() => group.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  assert.equal(useSheetWorkspace.getState().transform!.rotation, 90, 'Escape restores only the active rotation gesture');
  const calibrated = transformReference(sheet, { x: 40, y: 30, rotation: 90 }, useSheetWorkspace.getState().transform!);
  act(() => useSheetWorkspace.setState({ preview: calibrated, transform: null, picking: 'a' }));
  const pick = ui.querySelector('[data-plan-reference-picking="a"]')!;
  const uv = [0.25, 0.75];
  const sx = moved[0][0] + (moved[1][0] - moved[0][0]) * uv[0] + (moved[3][0] - moved[0][0]) * uv[1];
  const sy = moved[0][1] + (moved[1][1] - moved[0][1]) * uv[0] + (moved[3][1] - moved[0][1]) * uv[1];
  pointer(pick, 'pointerdown', sx, sy);
  assert.ok(useSheetWorkspace.getState().points[0]!.every((n, i) => Math.abs(n - uv[i]) < 1e-8));
  assert.equal(ui.querySelectorAll('[data-plan-reference-point="a"]').length, 1);
  act(() => group.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  assert.equal(useSheetWorkspace.getState().picking, null);
  assert.equal(useEngineeringPane.getState().pane?.kind, 'sheets', 'Escape cancels picking without closing the inspector');
  // A new upload is visible and selectable for picking before registration.
  act(() => useSheetWorkspace.setState({ preview: { ...sheet, id: 'new-upload' }, referenceId: null }));
  assert.equal(ui.querySelectorAll('[data-plan-reference-id]').length, 2);
  assert.equal(useViewerStore.getState().appearanceReferences.size, 1);
  // Explicit assignment disambiguates two coincident floor planes.
  act(() => useSheetWorkspace.setState({ preview: { ...sheet, id: 'new-upload', storey: { modelId: MODEL_ID, storeyId: 999 } } }));
  assert.equal(ui.querySelectorAll('[data-plan-reference-id]').length, 1);
  await settle();
});

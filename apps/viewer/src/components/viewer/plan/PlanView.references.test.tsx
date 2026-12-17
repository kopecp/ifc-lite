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
import { seedModelingSession, MODEL_ID, STOREY, UPPER_STOREY } from '@/test/modeling-session-fixture';
import { cleanup, render, settle, waitFor } from '@/test/render';
import { texturedProductPng } from '@/test/textured-product-fixture';
import { setRequestRemesh } from '@/lib/commands/modeling/transaction';
import { storeyWallAxes } from '@/lib/snap/sources/semantic-walls';
import { appearanceAssets } from '@/lib/appearance/model-assets';
import { placementFrameKey } from '@/lib/model-placement/persistence';
import { ownReference, type RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import '@/lib/commands/modeling/builtin';
import { PlanView } from './PlanView';

afterEach(() => {
  cleanup();
  useViewerStore.getState().exitModelWorkspace();
  useViewerStore.setState({ appearanceReferences: new Map() });
  appearanceAssets.clear();
});

it('fits and draws only the active floor raster, even with a raised workplane, then hides it on floor change', async t => {
  await seedModelingSession({ unit: 'millimetre', storeyOffset: [8, -5] });
  const state = useViewerStore.getState();
  assert.ok(state.enterModelWorkspace({ modelId: MODEL_ID, storeyId: UPPER_STOREY }));
  const asset = await appearanceAssets.add(texturedProductPng, { owner: { kind: 'source', id: 'floor' }, mimeType: 'image/png' });
  t.mock.method(appearanceAssets, 'decode', async () => ({ width: 1, height: 1, close() {} }));
  // Capture the affine transforms the real renderer sends to the canvas.
  const transforms: number[][] = [];
  const context = {
    save() {}, restore() {}, setTransform() {}, scale() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, clip() {},
    clearRect() { transforms.length = 0; },
    transform(...matrix: number[]) { transforms.push(matrix); },
    drawImage() {},
  };
  t.mock.method(window.HTMLCanvasElement.prototype, 'getContext', () => context);
  const frameKey = placementFrameKey(useViewerStore.getState());
  const sheet = ownReference({ id: 'sheet', sourceId: 'floor', assetId: asset.id, frameKey,
    visible: true, locked: false, opacity: 0.6,
    // A rotated 20 x 10 m sheet far from the empty storey's default 10 m view.
    cornersIfcWorld: [[40, 30, 3], [40, 50, 3], [50, 50, 3], [50, 30, 3]] });
  const register = (...records: RegisteredAppearanceReference[]) => {
    act(() => { useViewerStore.setState({ appearanceReferences: new Map(records.map(r => [r.id, r])) }); });
  };
  const ui = render(<PlanView layout="split" />);
  const layer = () => ui.querySelector('canvas[data-plan-layer="references"]');
  register(sheet, ownReference({ ...sheet, id: 'above', cornersIfcWorld: sheet.cornersIfcWorld.map(([x, y]) => [x, y, 6]) }),
    ownReference({ ...sheet, id: 'invisible', visible: false }), ownReference({ ...sheet, id: 'wrong', frameKey: 'other' }),
    ownReference({ ...sheet, id: 'vertical', cornersIfcWorld: [[0, 0, 3], [10, 0, 3], [10, 0, 0], [0, 0, 0]] }));
  await waitFor(() => transforms.length > 0, 'floor reference is painted after decoding');
  assert.equal(transforms.length, 2, 'only one quad, rendered as two triangles');
  const [a, b, c, d, x, y] = transforms[0];
  assert.ok(Math.abs(a) < 1e-8 && Math.abs(d) < 1e-8 && b < 0 && c > 0, 'rotation and Y flip preserved');
  assert.ok(Math.abs(-b / c - 2) < 1e-8, 'metre aspect ratio preserved');
  const svg = ui.querySelector('[data-plan-canvas]')!;
  const box = svg.getBoundingClientRect();
  assert.ok(x > 0 && x + c < box.width && y < box.height && y + b > 0, 'all four corners fit');
  // Trace the upper edge where it was actually painted. The resulting IFC
  // axis must measure 20 m in storey space, even with millimetre source units.
  const restore = setRequestRemesh(() => {});
  try {
    await act(async () => {
      state.startCommand('wall.place');
      for (const clientY of [y, y + b]) {
        for (const type of ['pointermove', 'pointerdown', 'pointerup']) {
          svg.dispatchEvent(new window.PointerEvent(type, {
            bubbles: true, cancelable: true, clientX: x, clientY, button: 0, pointerId: 1, altKey: true,
          }));
        }
      }
    });
    const current = useViewerStore.getState();
    const store = current.models.get(MODEL_ID)!.ifcDataStore!;
    const view = current.mutationViews.get(MODEL_ID)!;
    const axes = storeyWallAxes(store, view, UPPER_STOREY);
    assert.equal(axes.length, 1, 'a real wall was committed to the referenced floor');
    const [axis] = axes;
    assert.ok(Math.abs(axis.b[1] - axis.a[1] - 20) < 0.001);
    assert.ok(Math.abs(axis.a[1] - 35) < 0.001, 'workspace Y = 30 m minus floor origin Y = -5 m');
    await act(async () => { state.endCommand('cancel'); state.undo(MODEL_ID); });
    assert.equal(storeyWallAxes(store, view, UPPER_STOREY).length, 0);
  } finally { restore(); }
  await settle();
  await act(async () => { state.setWorkplane({ kind: 'storey', storeyId: UPPER_STOREY, offset: 3 }); });
  assert.ok(layer(), 'the roof tool still sees its own floor');
  await act(async () => { state.setSessionStorey(STOREY); });
  assert.equal(useViewerStore.getState().session?.storeyId, STOREY);
  assert.ok(!layer(), 'the lower floor is clear');
  await act(async () => { state.setSessionStorey(UPPER_STOREY); });
  assert.ok(layer());
  register({ ...sheet, opacity: 0 });
  assert.ok(!layer(), 'invisible sheets vanish immediately');
});

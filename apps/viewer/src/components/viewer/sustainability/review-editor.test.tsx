/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import '@/test/setup-dom.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, useState } from 'react';
import { advance, cleanup, click, press, render, type } from '@/test/render';
import { registerEnglish } from '@/i18n';
import type { PlanAnalysis } from '@/lib/sustainability/analyse-reference';
import type { Proposal } from '@/lib/sustainability/review-geometry';

afterEach(() => { cleanup(); sessionStorage.clear(); });
function analysis(proposals: Proposal[] = []): PlanAnalysis {
  const canvas = document.createElement('canvas'); canvas.width = 1000; canvas.height = 500;
  return { canvas, proposals, method: 'draft', truncated: false, warnings: [], metresPerPixel: 0.02, target: {
    modelId: 'm', storeyId: 1, widthMetres: 20, heightMetres: 10, wallHeight: 3, attachTo: null,
    reference: { id: 'editor-drawing', sourceId: 'source', assetId: 'a'.repeat(64), frameKey: 'frame', visible: true, locked: false, opacity: 1,
      cornersIfcWorld: [[0, 0, 0], [20, 0, 0], [20, -10, 0], [0, -10, 0]] },
  } };
}
function button(ui: HTMLElement, name: string) {
  const el = Array.from(ui.querySelectorAll('button')).find(item => item.textContent?.trim() === name); assert.ok(el, `Button ${name}`); return el;
}
function svg(ui: HTMLElement) {
  const el = ui.querySelector<SVGGElement>('[data-plan-layer="wall-review"]'); assert.ok(el);
  Object.defineProperty(el.ownerSVGElement!, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(0, 0, 1000, 500) });
  Object.defineProperty(el, 'setPointerCapture', { configurable: true, value: () => undefined });
  return el;
}
function pointer(el: Element, x: number, y: number, event = 'pointerdown', extra: PointerEventInit = {}) {
  act(() => { el.dispatchEvent(new window.PointerEvent(event, { bubbles: true, cancelable: true, pointerId: 1, button: 0, buttons: 1, clientX: x, clientY: y, ...extra })); });
}
async function mount(value: PlanAnalysis) {
  const { WallReview } = await import('./WallReview');
  const { wallReviewEn } = await import('@/i18n/catalogues/wall-review.en'); registerEnglish(wallReviewEn);
  const { reviewProjection } = await import('../plan/plan-review-surface');
  function Harness() {
    const [board, setBoard] = useState<SVGSVGElement | null>(null);
    const [fit, setFit] = useState({ scale: 50, offX: 0, offY: 0 });
    return <><svg ref={setBoard} data-plan-canvas width={1000} height={500} />
      <WallReview analysis={value} onClose={() => undefined} surface={{ svg: board, size: { width: 1000, height: 500 },
        panBy: (x, y) => setFit(f => ({ ...f, offX: f.offX + x, offY: f.offY + y })), refit: () => setFit({ scale: 50, offX: 0, offY: 0 }),
        projection: () => reviewProjection([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: -10 }, { x: 0, y: -10 }], fit) }} /></>;
  }
  const ui = render(<Harness />); await advance(0); return ui;
}
test('review editor draws on an empty detection, measures the calibrated sheet and resumes the saved sketch', async () => {
  const value = analysis(), ui = await mount(value), board = svg(ui);
  const { exportDraft } = await import('@/lib/sustainability/review-drafts');
  click(button(ui, 'Draw (D)')); pointer(board, 100, 100); pointer(board, 400, 100);
  let draft = exportDraft(value.target.reference); assert.ok(draft);
  assert.deepEqual(draft.state.walls[0].a, [0.1, 0.2]); assert.deepEqual(draft.state.walls[0].b, [0.4, 0.2]);
  assert.equal(draft.state.walls[0].thickness, 0.2);
  press(board, 'Enter'); click(button(ui, 'Measure (M)')); pointer(board, 100, 100); pointer(board, 400, 300);
  assert.equal(ui.querySelector('[aria-label="Measured distance"]')?.textContent, '7.211 m');
  click(button(ui, 'Undo')); assert.equal(exportDraft(value.target.reference)?.state.walls.length, 0);
  click(button(ui, 'Redo')); assert.equal(exportDraft(value.target.reference)?.state.walls.length, 1);
  cleanup(); const restored = await mount(value);
  assert.match(restored.textContent ?? '', /Resumed saved review/);
  assert.equal(restored.querySelectorAll('[data-wall-id]').length, 1);
  draft = exportDraft(value.target.reference); assert.equal(draft?.state.walls[0].thickness, 0.2);
});
test('review editor selects multiple walls, applies named layers, splits, deletes and restores them with keyboard undo', async () => {
  const value = analysis([{ a: [0.1, 0.2], b: [0.4, 0.2], thickness: 0.2, include: true, score: 1 },
    { a: [0.4, 0.2], b: [0.7, 0.2], thickness: 0.2, include: true, score: 1 }]);
  const ui = await mount(value), board = svg(ui), { exportDraft } = await import('@/lib/sustainability/review-drafts');
  const hits = ui.querySelectorAll('[data-wall-hit]'); pointer(hits[0], 200, 100); pointer(board, 200, 100, 'pointerup');
  pointer(hits[1], 500, 100, 'pointerdown', { ctrlKey: true });
  assert.equal(exportDraft(value.target.reference)?.state.selected.length, 2);
  assert.equal([...ui.querySelectorAll('summary')].filter(item => item.textContent === 'Material layers').length, 1);
  const name = ui.querySelector<HTMLInputElement>('[aria-label="Layer 1 name"]'); assert.ok(name); type(name, 'Brick');
  const lambda = ui.querySelector<HTMLInputElement>('[aria-label="Layer 1 conductivity"]'); assert.ok(lambda); type(lambda, '0.72');
  const form = name.closest('form'); assert.ok(form); act(() => form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })));
  assert.ok(exportDraft(value.target.reference)?.state.walls.every(wall => wall.layers?.[0].name === 'Brick' && wall.layers[0].conductivity === 0.72));
  click(button(ui, 'Split halfway')); assert.equal(exportDraft(value.target.reference)?.state.walls.length, 4);
  press(board, 'Delete'); assert.equal(exportDraft(value.target.reference)?.state.walls.length, 0);
  press(board, 'z', { ctrlKey: true }); assert.equal(exportDraft(value.target.reference)?.state.walls.length, 4);
  press(board, 'z', { ctrlKey: true }); assert.equal(exportDraft(value.target.reference)?.state.walls.length, 2);
  assert.equal(exportDraft(value.target.reference)?.state.walls[0].layers?.[0].name, 'Brick');
});
test('review editor commits a drag once and restores the complete gesture on undo', async () => {
  const value = analysis([{ a: [0.1, 0.2], b: [0.4, 0.2], thickness: 0.2, include: true, score: 1 }]);
  const ui = await mount(value), board = svg(ui), { exportDraft } = await import('@/lib/sustainability/review-drafts');
  const hit = ui.querySelector('[data-wall-hit]'); assert.ok(hit);
  pointer(hit, 200, 100); pointer(board, 200, 150, 'pointermove'); pointer(board, 200, 200, 'pointermove'); pointer(board, 200, 200, 'pointerup');
  assert.deepEqual(exportDraft(value.target.reference)?.state.walls[0].a, [0.1, 0.4]);
  click(button(ui, 'Undo')); assert.deepEqual(exportDraft(value.target.reference)?.state.walls[0].a, [0.1, 0.2]);
  assert.equal(button(ui, 'Undo').disabled, true, 'one complete pointer gesture is one undo step');
});

test('main Plan wall layer chains previews, cancels only the segment with Escape, pans in the shared frame and accepts a typed length', async () => {
  const value = analysis(), ui = await mount(value), board = svg(ui);
  const { exportDraft } = await import('@/lib/sustainability/review-drafts');
  assert.equal(ui.querySelectorAll('svg').length, 1, 'the editor portals into the original Plan SVG');
  assert.equal(ui.querySelectorAll('[role="dialog"]').length, 0);
  click(button(ui, 'Draw (D)')); pointer(board, 100, 100); pointer(board, 400, 100, 'pointermove');
  assert.ok(ui.querySelector('[data-wall-preview]'));
  const length = ui.querySelector('button[aria-label="Length (m)"]'); assert.ok(length); click(length);
  const field = ui.querySelector<HTMLInputElement>('input[aria-label="Length (m)"]'); assert.ok(field);
  type(field, '4'); press(field, 'Enter');
  assert.deepEqual(exportDraft(value.target.reference)?.state.walls[0].b.map(n => +n.toFixed(9)), [0.3, 0.2]);
  pointer(board, 300, 250, 'pointermove'); assert.ok(ui.querySelector('[data-wall-preview]'));
  press(board, 'Escape'); press(board, 'Escape');
  assert.equal(ui.querySelectorAll('[data-wall-preview]').length, 0);
  assert.equal(exportDraft(value.target.reference)?.state.walls.length, 1);
  assert.ok(ui.querySelector('[data-plan-layer="wall-review"]'), 'Escape never dismisses the tool or workspace');
  pointer(board, 500, 300, 'pointerdown', { button: 1 }); pointer(board, 600, 350, 'pointermove', { button: 1 }); pointer(board, 600, 350, 'pointerup', { button: 1 });
  pointer(board, 200, 150); pointer(board, 300, 150);
  assert.deepEqual(exportDraft(value.target.reference)?.state.walls[1].a, [0.1, 0.2], 'pan and drawing share the exact same inverse Plan transform');
});

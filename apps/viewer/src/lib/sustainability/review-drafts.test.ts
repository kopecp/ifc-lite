/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import '@/test/setup-dom.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';
const ref: RegisteredAppearanceReference = { id: 'drawing', sourceId: 'source', assetId: 'a'.repeat(64),
  cornersIfcWorld: [[0, 0, 0], [20, 0, 0], [20, -10, 0], [0, -10, 0]], frameKey: 'frame', visible: true, locked: false, opacity: 1 };
afterEach(() => sessionStorage.clear());
test('review draft round-trips layered geometry and settings across a renamed reference, but not a changed image or calibration', async () => {
  const { saveDraft, exportDraft, importDraft, initialReviewSettings, clearDraft } = await import('./review-drafts');
  const state = { walls: [{ id: 'wall', a: [0.1, 0.2] as const, b: [0.7, 0.2] as const, include: true, score: 1,
    thickness: 0.25, layers: [{ name: 'Brick', thickness: 0.25, conductivity: 0.6 }] }], selected: ['wall'] };
  saveDraft(ref, state, { ...initialReviewSettings, thickness: 0.3 });
  const draft = exportDraft(ref);
  assert.ok(draft);
  const renamed = { ...ref, id: 'restored-drawing' };
  importDraft(renamed, JSON.parse(JSON.stringify(draft)));
  assert.deepEqual(exportDraft(renamed)?.state, state);
  assert.equal(exportDraft(renamed)?.settings.thickness, 0.3);
  assert.throws(() => importDraft({ ...ref, assetId: 'b'.repeat(64) }, draft), /another drawing/);
  assert.throws(() => importDraft({ ...ref, cornersIfcWorld: [[0, 0, 1], [20, 0, 1], [20, -10, 1], [0, -10, 1]] }, draft), /calibration/);
  clearDraft(ref); assert.equal(exportDraft(ref), undefined);
});
test('review project import rejects nonfinite geometry, excessive walls, inconsistent layers and unsupported versions', async () => {
  const { saveDraft, exportDraft, importDraft, initialReviewSettings } = await import('./review-drafts');
  const wall = { id: 'w', a: [0.1, 0.2] as const, b: [0.5, 0.2] as const, include: true, score: 1, thickness: 0.2 };
  saveDraft(ref, { walls: [wall], selected: [] }, initialReviewSettings);
  const draft = exportDraft(ref); assert.ok(draft);
  assert.throws(() => importDraft(ref, { ...draft, version: 2 }), /another drawing/);
  assert.throws(() => importDraft(ref, { ...draft, state: { walls: [{ ...wall, a: [NaN, 0] }], selected: [] } }), /number/);
  assert.throws(() => importDraft(ref, { ...draft, state: { walls: Array(201).fill(wall), selected: [] } }), /Too many/);
  assert.throws(() => importDraft(ref, { ...draft, state: { walls: [{ ...wall, layers: [{ name: 'Wrong', thickness: 0.5 }] }], selected: [] } }), /do not match/);
});
test('normalized axes follow a rigid move between floors while archives still require the exact quad', async () => {
  const { saveDraft, exportDraft, initialReviewSettings, validateDraft, ChangedDrawingDraft } = await import('./review-drafts');
  const wall = { id: 'w', a: [0.1, 0.2] as const, b: [0.5, 0.2] as const, include: true, score: 1, thickness: 0.2 };
  saveDraft(ref, { walls: [wall], selected: ['w'] }, initialReviewSettings);
  const moved: RegisteredAppearanceReference = { ...ref, cornersIfcWorld: [[7, 9, 3], [7, 29, 3], [17, 29, 3], [17, 9, 3]] };
  const placed = exportDraft(moved);
  assert.deepEqual(placed?.state.walls[0], wall);
  assert.ok(validateDraft(moved, placed));
  assert.throws(() => validateDraft(ref, placed), /calibration/);
  assert.throws(() => exportDraft({ ...moved, cornersIfcWorld: [[7, 9, 3], [7, 29, 3], [-3, 29, 3], [-3, 9, 3]] }), ChangedDrawingDraft);
  assert.deepEqual(exportDraft(ref)?.state.selected, ['w']);
});

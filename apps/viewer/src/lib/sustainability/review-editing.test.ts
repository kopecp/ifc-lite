/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EditorWall } from './review-editing';
const size = { widthMetres: 20, heightMetres: 10 };
const base: EditorWall = { id: 'a', a: [0.1, 0.2], b: [0.4, 0.2], thickness: 0.2, score: 1, include: true };
test('review snaps in metres on a non-square sheet and preserves the orthogonal constraint', async () => {
  const { snapPoint } = await import('./review-editing');
  assert.deepEqual(snapPoint([0.4005, 0.203], [base], size, 0.04), base.b);
  assert.deepEqual(snapPoint([0.25, 0.203], [base], size, 0.04), [0.25, 0.2]);
  const offAxis: EditorWall = { ...base, a: [0.3, 0.201], b: [0.3, 0.5] };
  assert.deepEqual(snapPoint([0.3, 0.201], [offAxis], size, 0.1, [0.1, 0.2]), [0.3, 0.2]);
});
test('review split retains material layers and merge refuses a gap or nonparallel walls', async () => {
  const { splitWall, mergeWalls } = await import('./review-editing');
  const layers = [{ name: 'Brick', thickness: 0.2, conductivity: 0.7 }];
  const split = splitWall({ ...base, layers }, [0.25, 0.3], size);
  assert.deepEqual(split.map(w => [w.a, w.b]), [[[0.1, 0.2], [0.25, 0.2]], [[0.25, 0.2], [0.4, 0.2]]]);
  assert.deepEqual(split[1].layers, layers);
  assert.notEqual(split[0].id, split[1].id);
  const merged = mergeWalls(split, size, false, 0.1);
  assert.deepEqual([merged.a, merged.b], [base.a, base.b]);
  assert.throws(() => splitWall(base, base.a, size), /5 cm/);
  assert.throws(() => mergeWalls([base, { ...base, id: 'b', a: [0.5, 0.2], b: [0.7, 0.2] }], size, false, 0.1), /gap/);
  assert.throws(() => mergeWalls([base, { ...base, id: 'b', b: [0.4, 0.4] }], size, false, 0.1), /parallel/);
});
test('review parallel face merge measures physical separation and rejects mismatched ends', async () => {
  const { mergeWalls } = await import('./review-editing');
  const face: EditorWall = { ...base, id: 'b', a: [0.1, 0.23], b: [0.4, 0.23] };
  const merged = mergeWalls([base, face], size, true, 0.1);
  assert.ok(Math.abs(merged.thickness - 0.3) < 1e-8);
  assert.deepEqual(merged.a, [0.1, 0.215]);
  assert.throws(() => mergeWalls([base, { ...face, a: [0.2, 0.23] }], size, true, 0.1), /matching ends/);
});
test('review history groups geometric changes and preserves deleted walls and layers on undo', async () => {
  const { editorReducer } = await import('./review-editing');
  const initial = { present: { walls: [base], selected: ['a'] }, past: [], future: [] };
  const changed = editorReducer(initial, { type: 'edit', next: { walls: [], selected: [] } });
  const undone = editorReducer(changed, { type: 'undo' });
  assert.deepEqual(undone.present, initial.present);
  assert.equal(editorReducer(undone, { type: 'redo' }).present.walls.length, 0);
});
test('review layered face merge preserves source material names and lambda while fitting measured separation', async () => {
  const { mergeLayerComposition } = await import('./review-editing');
  const layers = mergeLayerComposition([{ ...base, layers: [{ name: 'Brick', thickness: 0.2, conductivity: 0.72 }] },
    { ...base, id: 'b', layers: [{ name: 'Insulation', thickness: 0.1, conductivity: 0.036 }] }], 0.45, true);
  assert.deepEqual(layers.map(layer => layer.name), ['Brick', 'Insulation']);
  assert.ok(Math.abs(layers[0].thickness - 0.3) < 1e-8);
  assert.ok(Math.abs(layers[1].thickness - 0.15) < 1e-8);
  assert.equal(layers[1].conductivity, 0.036);
  assert.equal(mergeLayerComposition([base], 0.2, false).length, 2);
});

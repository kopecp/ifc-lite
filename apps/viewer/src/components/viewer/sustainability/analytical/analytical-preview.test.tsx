/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import '@/test/setup-dom.js';
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { useViewerStore } from '@/store';
import { render, click, cleanup, settle } from '@/test/render.js';
import { registerEnglish } from '@/i18n';
import { analyticalEn } from '@/i18n/catalogues/analytical.en';
import type { AnalyticalInput } from '@/lib/sustainability/analytical-source';
import type { AnalyticalModel } from '@/lib/sustainability/analytical-model';
import { Preview } from './Preview';

registerEnglish(analyticalEn);
const initial = useViewerStore.getState();
afterEach(() => {
  cleanup();
  useViewerStore.setState(initial, true);
});

test('the analytical inspector filters zones, shows wall thermal layers, and prevents stale downloads without WebGL', async () => {
  const input: AnalyticalInput = {
    source: { name: 'Two rooms', storeys: [], tolerance: .15 }, toScene: point => point, diagnostics: [],
    current: state => state.mutationVersion === initial.mutationVersion,
  };
  const model: AnalyticalModel = {
    zones: [{ id: 'a', name: 'Office', volume: 36 }, { id: 'b', name: 'Lobby', volume: 24 }],
    surfaces: [
      { id: 'W', kind: 'ExteriorWall', points: [[0, 0, 0], [1, 0, 0], [1, 0, 3], [0, 0, 3]], adjacent: ['a'] },
      { id: 'I', kind: 'InteriorWall', points: [[1, 0, 0], [1, 2, 0], [1, 2, 3], [1, 0, 3]], adjacent: ['a', 'b'],
        wallId: '#12', layers: [{ name: 'Brick', thickness: .18, conductivity: .72 }] },
    ], diagnostics: ['Two spaces'], gbxml: '<gbXML/>', hbjson: { rooms: [] },
  };
  const ui = render(<Preview input={input} model={model} onClose={() => {}} onBack={() => {}} />);
  const [zones, faces] = ui.querySelectorAll('select');
  const choose = (select: HTMLSelectElement, id: string) => {
    act(() => {
      select.value = id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  assert.match(ui.textContent ?? '', /WebGL 2/);
  choose(zones, 'b');
  assert.equal(faces.querySelector('option[value=W]'), null, 'the other room’s exterior is hidden');
  choose(faces, 'I');
  assert.match(ui.textContent ?? '', /Brick · 18 cm/);
  assert.match(ui.textContent ?? '', /λ 0.72/);
  assert.match(ui.textContent ?? '', /#12/);
  const downloads = () => [...ui.querySelectorAll('button')].filter(button => button.textContent?.startsWith('Export'));
  assert.equal(downloads().length, 2);
  assert.ok(downloads().every(button => !button.disabled));
  act(() => { useViewerStore.setState({ mutationVersion: initial.mutationVersion + 1 }); });
  await settle();
  assert.match(ui.textContent ?? '', /project changed/);
  assert.equal(downloads().length, 2);
  assert.ok(downloads().every(button => button.disabled));
  click(ui.querySelector('input[type="checkbox"]')!);
  assert.ok(faces.disabled);
});

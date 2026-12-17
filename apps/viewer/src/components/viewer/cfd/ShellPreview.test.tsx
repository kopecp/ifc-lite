/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import '@/test/setup-dom.js';
import assert from 'node:assert/strict';
import { afterEach, it } from 'node:test';
import { cleanup, click, render } from '@/test/render';
import { registerEnglish } from '@/i18n';
import { cfdEn } from '@/i18n/catalogues/cfd.en';
import { buildCfdShell } from '@/lib/cfd/build';
import type { CfdResult, CfdSource } from '@/lib/cfd/types';
import { ShellPreview } from './ShellPreview';

registerEnglish(cfdEn);
afterEach(cleanup);

// A single sloped triangle has three open edges. It must remain inspectable
// even though it cannot enclose a CFD obstacle at this repair setting.
const source: CfdSource = {
  version: 1, origin: [6, 8, 0], positions: [0, 0, 0, 1, 0, 0, 0, 1, 1], indices: [0, 1, 2],
  parts: [{ firstTriangle: 0, triangleCount: 1, ifcType: 'IfcWall', elementId: 1 }],
  sources: [], gapTolerance: 0, sealOpenings: false, allowWrap: false,
};
const open: CfdResult = {
  version: 1, origin: source.origin, positions: source.positions, indices: source.indices,
  diagnostics: {
    algorithm: 'exterior-3d', extraction: 'source-faces', units: 'm', axes: 'IFC Z-up', gapTolerance: 0, sealOpenings: false, allowWrap: false,
    sealedOpenings: 0, patchedHoles: 0, inputTriangles: 1, outputTriangles: 1, outputVertices: 3,
    boundaryEdges: 3, nonManifoldEdges: 0, orientationErrors: 3, nonManifoldVertices: 3,
    degenerateTriangles: 0, selfIntersections: 0, watertight: false, components: 1, volume: 0,
    area: Math.sqrt(2) / 2, excludedTriangles: 0, excludedClasses: {}, warnings: [],
  },
};

it('allows a diagnostic report for an open surface while blocking STL export', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(open));
  const result = await buildCfdShell(source, new AbortController().signal);
  const ui = render(<ShellPreview input={{ source, current: () => true }} result={result} onBack={cleanup} />);
  const buttons = [...ui.querySelectorAll('button')];
  const stl = buttons.find(button => button.textContent === cfdEn['cfd.exportStl']);
  const report = buttons.find(button => button.textContent === cfdEn['cfd.exportReport']);
  assert.ok(stl?.disabled);
  assert.ok(report && !report.disabled);
  const blobs: Blob[] = [];
  t.mock.method(URL, 'createObjectURL', (blob: Blob) => { blobs.push(blob); return 'blob:cfd-report'; });
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', () => undefined);
  click(report);
  assert.equal(blobs.length, 1);
  assert.equal(blobs[0].type, 'application/json');
  const metadata = JSON.parse(await blobs[0].text());
  assert.equal(metadata.diagnostics.boundaryEdges, 3);
  assert.equal(metadata.diagnostics.watertight, false);
  assert.deepEqual(metadata.origin, source.origin);
});

it('distinguishes a set of closed fragments from a single closed exterior and shows omitted geometry', () => {
  const result = { ...open, diagnostics: { ...open.diagnostics, watertight: true, components: 178, volume: 19.36,
    boundaryEdges: 0, orientationErrors: 0, nonManifoldVertices: 0 } };
  const input = { source: { ...source, visibilityExcludedTriangles: 42 }, current: () => true };
  const ui = render(<ShellPreview input={input} result={result} onBack={cleanup} />);
  assert.ok(ui.textContent?.includes('178 · ' + cfdEn['cfd.disconnected']));
  assert.ok(ui.textContent?.includes(cfdEn['cfd.omitted'] + ' · 42'));
  assert.ok(!ui.textContent?.includes(cfdEn['cfd.closed']));
});

it('rejects invalid repair counts and an unverified self-intersection check', async t => {
  for (const field of [{ extraction: 'alpha-wrap' }, { sealedOpenings: 1 }, { patchedHoles: -1 }, { selfIntersections: 'not_checked' }]) {
    const fetch = t.mock.method(globalThis, 'fetch', async () =>
      Response.json({ ...open, diagnostics: { ...open.diagnostics, ...field } }));
    await assert.rejects(buildCfdShell(source, new AbortController().signal), { message: cfdEn['cfd.invalidResult'] });
    fetch.mock.restore();
  }
});

it('manual edits transfer only the preview and refuse invalid triangles or a shifted origin', async t => {
  const { proposePatch, applyPatch } = await import('@/lib/cfd/build');
  const requests: Blob[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.ok(init.body instanceof Blob);
    requests.push(init.body);
    return Response.json(requests.length === 1
      ? { kind: 'bridge', indices: [1, 2, 3], removedTriangles: [] }
      : { ...open, origin: [0, 0, 0], diagnostics: { ...open.diagnostics, manualRepairs: 1 } });
  });
  const signal = new AbortController().signal;
  await assert.rejects(proposePatch(open, [[0, 1], [1, 2]], true, signal), { message: cfdEn['cfd.invalidResult'] });
  await assert.rejects(applyPatch(source, open, [[0, 1], [1, 2]], true, signal), { message: cfdEn['cfd.invalidResult'] });
  assert.equal(requests.length, 2);
  for (const [i, request] of requests.entries()) {
    const bytes = await request.arrayBuffer();
    const size = new DataView(bytes).getUint32(8, true);
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 16, size)));
    assert.equal(header.operation, i ? 'repair' : 'propose');
    assert.equal(header.selectedOnly, true);
    assert.deepEqual(header.edges, [[0, 1], [1, 2]]);
    assert.equal(header.parts, undefined);
    assert.equal(header.sources, undefined);
  }
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import '@/test/setup-dom.js';
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { useViewerStore } from '@/store';
import { appearanceAssets } from '@/lib/appearance/model-assets';
import { PdfAppearanceSource } from '@/lib/appearance/pdf/source-document';
import { registerPdfDocument, removePdfDocument } from '@/lib/appearance/pdf/documents';
import { runPdfJob, type PdfEngineBackend } from '@/lib/appearance/pdf/engine';
import type { PdfWorkerClient } from '@/lib/appearance/pdf/worker-client';
import { controlledPdf } from '@/lib/appearance/pdf/fixtures';
import { rasterRecipe } from '@/lib/appearance/pdf/raster-recipe';
import { pdfLandmarkFraction } from '@/lib/appearance/pdf/calibration';
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import type { DetectedWall } from './detect-walls';

const initialState = useViewerStore.getState(), documents: string[] = [];
afterEach(() => {
  for (const key of documents.splice(0)) removePdfDocument(key);
  useViewerStore.setState(initialState, true);
});
async function drawing({ rotation = 0, beforeText }: { rotation?: 0 | 90; beforeText?: () => Promise<void> } = {}) {
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const bytes = controlledPdf('BT /F1 6 Tf 20 40 Td (gr. 25 cm) Tj ET\nBT /F1 6 Tf 20 60 Td (sciana 20 cm) Tj ET\nBT /F1 6 Tf 20 80 Td (25 cm) Tj ET\n',
    '/Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >>');
  const options = { disableFontFace: true, useSystemFonts: false };
  const backend: PdfEngineBackend = { getDocument: pdf.getDocument, options, surface() { throw new Error('Text must not render.'); } };
  const worker: PdfWorkerClient = {
    async run(source, job, request) { if (job.kind === 'text') await beforeText?.(); return runPdfJob(backend, source, job, request); },
    cancel() {}, dispose() {},
  };
  const source = await PdfAppearanceSource.open(new File([bytes], 'labels.pdf'), appearanceAssets, { worker });
  documents.push(registerPdfDocument(source));
  const loading = pdf.getDocument({ ...options, data: bytes.slice() });
  const document = await loading.promise, page = await document.getPage(1);
  let recipe: ReturnType<typeof rasterRecipe>;
  try { recipe = rasterRecipe(page, { pageNumber: 1, rotation, dpi: 72,
    ...(rotation === 90 ? { cropPoints: [10, 5, 180, 130] as [number, number, number, number] } : {}) }); }
  finally { page.cleanup(); await loading.destroy(); }
  const reference: RegisteredAppearanceReference = {
    id: 'pdf', sourceId: 'original', assetId: 'a'.repeat(64), frameKey: 'local-engineering:m:z-up',
    cornersIfcWorld: [[0, 0, 0], [10, 0, 0], [10, -10, 0], [0, -10, 0]], visible: true, locked: false, opacity: 1,
    pdf: { documentSha256: source.id, recipe },
  };
  useViewerStore.setState({ appearanceReferences: new Map([[reference.id, reference]]) });
  const walls: DetectedWall[] = [40, 60, 80].map(y => ({ a: pdfLandmarkFraction(recipe, [15, y]), b: pdfLandmarkFraction(recipe, [70, y]), thickness: 0.1, score: 0.8 }));
  return { reference, walls, source };
}

for (const rotation of [0, 90] as const) test(`explicit PDF labels match normalized wall axes through native rotation, UserUnit and extra crop (${rotation})`, async () => {
  const { wallLabelEvidence } = await import('./wall-labels');
  const { reference, walls } = await drawing({ rotation });
  const before = structuredClone(walls);
  const evidence = await wallLabelEvidence(reference, walls, { maxDistanceMetres: 0.25 });
  assert.deepEqual(evidence.map(row => [row.wallIndex, row.thicknessMetres]), [[0, 0.25], [1, 0.2]]);
  assert.deepEqual(walls, before, 'label evidence never adjusts proposal geometry');
  assert.ok(evidence.every(row => row.text !== '25 cm'), 'bare dimensions are never classified as wall thickness');
});

test('equally close wall candidates receive no arbitrary label assignment', async () => {
  const { wallLabelEvidence } = await import('./wall-labels');
  const { reference, walls } = await drawing();
  assert.deepEqual(await wallLabelEvidence(reference, [walls[0], walls[0]], { maxDistanceMetres: 0.25 }), []);
});

test('late text extraction cannot attach evidence to a reference edited during the PDF job', async () => {
  const { wallLabelEvidence } = await import('./wall-labels');
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const { reference, walls } = await drawing({ beforeText: () => waiting });
  const pending = wallLabelEvidence(reference, walls, { maxDistanceMetres: 0.25 });
  useViewerStore.setState({ appearanceReferences: new Map([[reference.id, { ...reference, opacity: 0.5 }]]) });
  release();
  await assert.rejects(pending, /drawing or original PDF changed/);
});

test('cancelled label extraction does not return evidence', async () => {
  const { wallLabelEvidence } = await import('./wall-labels');
  const { reference, walls } = await drawing();
  const controller = new AbortController(); controller.abort();
  await assert.rejects(wallLabelEvidence(reference, walls, { signal: controller.signal }), /abort/i);
});

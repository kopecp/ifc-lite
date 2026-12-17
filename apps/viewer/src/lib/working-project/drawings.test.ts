/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import '@/test/setup-dom.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { jsPDF } from 'jspdf';
import { useViewerStore } from '@/store';
import { fixtureModel, fixtureModels } from '@/test/store-fixture';
import { appearanceAssets } from '@/lib/appearance/model-assets';
import { placementFrameKey } from '@/lib/model-placement/persistence';
import { PdfAppearanceSource } from '@/lib/appearance/pdf/source-document';
import { findPdfDocument, registerPdfDocument, removePdfDocument } from '@/lib/appearance/pdf/documents';
import { runPdfJob, type PdfEngineBackend } from '@/lib/appearance/pdf/engine';
import type { PdfWorkerClient } from '@/lib/appearance/pdf/worker-client';
import { controlledPdf } from '@/lib/appearance/pdf/fixtures';
import { rasterRecipe } from '@/lib/appearance/pdf/raster-recipe';
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';
const initial = useViewerStore.getState(), documents: string[] = [];
const png = () => new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'));
function reset() {
  useViewerStore.setState(initial, true);
  for (const key of documents.splice(0)) removePdfDocument(key);
  appearanceAssets.clear(); sessionStorage.clear();
}
afterEach(reset);
function storage() {
  const blobs = new Map<string, Blob>();
  return { blobs, async put(blob: Blob) {
    const bytes = await blob.arrayBuffer(), digest = await crypto.subtle.digest('SHA-256', bytes);
    const hash = Buffer.from(digest).toString('hex'); blobs.set(hash, blob); return hash;
  }, async get(hash: string) { const blob = blobs.get(hash); assert.ok(blob, 'stored blob exists'); return blob; } };
}
async function reference(): Promise<RegisteredAppearanceReference> {
  const asset = await appearanceAssets.add(png(), { owner: { kind: 'source', id: 'test' } });
  return { id: 'drawing', sourceId: 'original', assetId: asset.id, frameKey: placementFrameKey(useViewerStore.getState()),
    cornersIfcWorld: [[10, 20, 3], [30, 20, 3], [30, 10, 3], [10, 10, 3]], opacity: 0.6, locked: false, visible: true };
}
async function pdfFixture(password?: string) {
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const encrypted = password ? new jsPDF({ encryption: { userPassword: password, ownerPassword: 'owner-private' } }) : undefined;
  encrypted?.text('gr. 25 cm', 10, 10);
  const bytes = encrypted ? new Uint8Array(encrypted.output('arraybuffer')) : controlledPdf('BT /F1 6 Tf 20 40 Td (gr. 25 cm) Tj ET\n',
    '/Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >>');
  const options = { disableFontFace: true, useSystemFonts: false };
  const engine: PdfEngineBackend = { getDocument: pdf.getDocument, options, surface() { throw new Error('Persistence does not rerasterize drawings.'); } };
  const worker = (): PdfWorkerClient => ({ run(source, job, request) { return runPdfJob(engine, source, job, request); }, cancel() {}, dispose() {} });
  const source = await PdfAppearanceSource.open(new File([bytes], 'plan.pdf'), appearanceAssets, { worker: worker(), password });
  documents.push(registerPdfDocument(source));
  const loading = pdf.getDocument({ ...options, data: bytes.slice(), password });
  const page = await (await loading.promise).getPage(1);
  const recipe = rasterRecipe(page, { pageNumber: 1, maxDimension: 1, maxPixels: 1, dpi: 72 });
  page.cleanup(); await loading.destroy();
  const ref = await reference();
  const item: RegisteredAppearanceReference = { ...ref, pdf: { documentSha256: source.id, recipe }, calibration: {
    rasterToSource: [recipe.pixelToPdf[0], recipe.pixelToPdf[1], recipe.pixelToPdf[2], recipe.pixelToPdf[3], recipe.pixelToPdf[4], recipe.pixelToPdf[5]],
    rasterSize: [1, 1], sourcePoints: [[10, 20], [110, 20]], distanceMetres: 20,
    worldAnchor: [10, 20, 3], worldDirection: [1, 0, 0], planeNormal: [0, 0, 1],
  } };
  useViewerStore.getState().addAppearanceReference(item);
  return { item, source, worker, bytes };
}
test('working project drawings round-trip original image, calibrated placement and layered review without creating IFC', async () => {
  const { saveDrawings, restoreDrawings } = await import('./drawings');
  const { saveDraft, exportDraft, initialReviewSettings } = await import('@/lib/sustainability/review-drafts');
  const ref = await reference(); useViewerStore.getState().addAppearanceReference(ref);
  saveDraft(ref, { walls: [{ id: 'w', a: [0.1, 0.2], b: [0.4, 0.2], thickness: 0.2, score: 1, include: true,
    layers: [{ name: 'Brick', thickness: 0.2, conductivity: 0.72 }] }], selected: ['w'] }, initialReviewSettings);
  const io = storage(), saved = JSON.parse(JSON.stringify(await saveDrawings(io.put)));
  reset(); await restoreDrawings(saved, io.get);
  const restored = useViewerStore.getState().appearanceReferences.get(ref.id); assert.ok(restored);
  assert.deepEqual(restored.cornersIfcWorld, ref.cornersIfcWorld); assert.equal(restored.opacity, 0.6);
  assert.deepEqual(appearanceAssets.encoded(ref.assetId), png());
  assert.equal(exportDraft(restored)?.state.walls[0].layers?.[0].conductivity, 0.72);
  assert.equal(useViewerStore.getState().models.size, 0, 'restoring drawings never creates IFC elements or loads models');
});
test('sheet storeys survive undo, redo, portable drawing storage and a remapped IFC session', async () => {
  const { saveDrawings, restoreDrawings } = await import('./drawings');
  const { seedModelingSession, MODEL_ID, UPPER_STOREY } = await import('@/test/modeling-session-fixture');
  await seedModelingSession();
  const io = storage(), ref = await reference(), state = useViewerStore.getState();
  const assigned = { modelId: MODEL_ID, storeyId: UPPER_STOREY, globalId: '2hQBAVPOr5VxhS3Jl0O47i' };
  state.addAppearanceReference(ref);
  state.replaceAppearanceReference(ref.id, { ...ref, storey: assigned });
  const current = () => useViewerStore.getState().appearanceReferences.get(ref.id);
  state.replayAppearanceReference('undo');
  assert.equal(current()?.storey, undefined);
  state.replayAppearanceReference('redo');
  assert.deepEqual(current()?.storey, assigned);
  const saved = JSON.parse(JSON.stringify(await saveDrawings(io.put)));
  reset();
  await seedModelingSession();
  const loaded = useViewerStore.getState().models.get(MODEL_ID)!;
  useViewerStore.setState(fixtureModels({ ...loaded, id: 'reopened' }));
  await restoreDrawings(saved, io.get);
  assert.deepEqual(current()?.storey, { ...assigned, modelId: 'reopened' });
  assert.deepEqual(current()?.cornersIfcWorld, ref.cornersIfcWorld);
});

test('a change of scale warns on save and leaves the old session draft for undo', async () => {
  const { saveDrawings } = await import('./drawings');
  const { saveDraft, exportDraft, initialReviewSettings } = await import('@/lib/sustainability/review-drafts');
  const original = await reference(), io = storage(), state = useViewerStore.getState();
  state.addAppearanceReference(original);
  saveDraft(original, { walls: [], selected: [] }, initialReviewSettings);
  state.replaceAppearanceReference(original.id, { ...original,
    cornersIfcWorld: [[10, 20, 3], [50, 20, 3], [50, 0, 3], [10, 0, 3]] });
  const saved = JSON.parse(JSON.stringify(await saveDrawings(io.put)));
  assert.match(saved.warnings[0], /wall review was omitted/);
  assert.equal(saved.drawings[0].draft, undefined);
  state.replayAppearanceReference('undo');
  assert.ok(exportDraft(useViewerStore.getState().appearanceReferences.get(original.id)!));
});
test('working project drawings retain actual PDF originals and reopen text after a session reset', async t => {
  const { saveDrawings, restoreDrawings } = await import('./drawings');
  const { item, source, worker, bytes } = await pdfFixture();
  const copy = source.originalBytes(); copy.fill(0); assert.deepEqual(source.originalBytes(), bytes, 'export returns an owned byte copy');
  const io = storage(), saved = await saveDrawings(io.put), id = source.id;
  assert.equal(io.blobs.size, 2);
  reset();
  const originalOpen = PdfAppearanceSource.open.bind(PdfAppearanceSource);
  t.mock.method(PdfAppearanceSource, 'open', (file: File, inventory: typeof appearanceAssets) => originalOpen(file, inventory, { worker: worker() }));
  await restoreDrawings(saved, io.get);
  const restored = findPdfDocument(id); assert.ok(restored);
  const text = await restored.document.text(1); assert.ok(text.spans.some(span => span.text === 'gr. 25 cm'));
  assert.deepEqual(restored.document.originalBytes(), bytes);
  assert.ok(useViewerStore.getState().appearanceReferences.has(item.id));
});
test('working project drawings omit password-protected originals and report their saved raster explicitly', async () => {
  const { saveDrawings, restoreDrawings } = await import('./drawings');
  const { item, source } = await pdfFixture('private-drawing-password');
  assert.equal(source.passwordProtected, true);
  const io = storage(), saved = await saveDrawings(io.put), text = JSON.stringify(saved);
  assert.equal(io.blobs.size, 1); assert.match(text, /password-protected PDF omitted/);
  assert.ok(!text.includes('private-drawing-password')); assert.ok(!text.includes('owner-private'));
  reset(); await restoreDrawings(saved, io.get);
  assert.ok(useViewerStore.getState().appearanceReferences.has(item.id));
  assert.equal(findPdfDocument(item.pdf!.documentSha256), undefined);
});
test('working project drawings reject corrupt assets and foreign coordinate frames before publishing', async () => {
  const { saveDrawings, restoreDrawings } = await import('./drawings');
  const ref = await reference(); useViewerStore.getState().addAppearanceReference(ref);
  const io = storage(), saved = await saveDrawings(io.put); reset();
  await assert.rejects(restoreDrawings(saved, async () => new Blob(['corrupt'])), /SHA-256 mismatch/);
  assert.equal(useViewerStore.getState().appearanceReferences.size, 0);
  const foreign = { version: 1, drawings: [{ reference: { ...ref, frameKey: 'foreign-frame' }, image: ref.assetId, name: 'Plan' }], warnings: [] };
  let reads = 0;
  await assert.rejects(restoreDrawings(foreign, async hash => { reads++; return io.get(hash); }), /coordinates/);
  assert.equal(reads, 0);
  await assert.rejects(restoreDrawings({ version: 99, drawings: [], warnings: [] }, io.get), /Unsupported/);
});

test('opening a sheet tolerates a model refresh but rejects a new IFC store with the same ID', async () => {
  const { saveDrawings, restoreDrawings } = await import('./drawings');
  const model = fixtureModel('arch');
  useViewerStore.setState(fixtureModels(model));
  const ref = await reference(); useViewerStore.getState().addAppearanceReference(ref);
  const io = storage(), saved = await saveDrawings(io.put);
  reset();
  useViewerStore.setState(fixtureModels(model));
  await assert.rejects(restoreDrawings(saved, async hash => {
    useViewerStore.setState(fixtureModels(fixtureModel('arch')));
    return io.get(hash);
  }), /workspace changed/);
  assert.equal(useViewerStore.getState().appearanceReferences.size, 0);
  useViewerStore.setState(fixtureModels(model));
  await restoreDrawings(saved, async hash => {
    useViewerStore.setState(fixtureModels({ ...model, collapsed: true }));
    return io.get(hash);
  });
  assert.deepEqual(useViewerStore.getState().appearanceReferences.get(ref.id)?.cornersIfcWorld, ref.cornersIfcWorld);
});

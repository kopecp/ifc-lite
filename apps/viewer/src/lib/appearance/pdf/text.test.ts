/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPdfJob, type PdfEngineBackend } from './engine';
import { controlledPdf, pdfStream } from './fixtures';

const font = '/Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >>';
async function backend(): Promise<PdfEngineBackend> {
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return { getDocument: pdf.getDocument, options: { disableFontFace: true, useSystemFonts: false },
    surface() { throw new Error('Text extraction must not rasterize the PDF.'); } };
}
test('embedded labels retain native baselines, selected page and source digest on a rotated UserUnit PDF', async () => {
  const source = controlledPdf('BT /F1 6 Tf 20 40 Td (gr. 25 cm) Tj ET\n', font);
  const copy = source.slice();
  const result = await runPdfJob(await backend(), source, { kind: 'text', request: { pageNumber: 1 } });
  assert.equal(result.kind, 'text');
  if (result.kind !== 'text') throw new Error('Missing PDF text operation');
  assert.deepEqual(source, copy, 'the PDF source buffer stays owned by its session');
  assert.deepEqual(result.page.page.viewBox, [10, 20, 110, 92]);
  assert.equal(result.page.page.userUnit, 2);
  assert.equal(result.page.page.intrinsicRotation, 90);
  const label = result.page.spans.find(span => span.text === 'gr. 25 cm');
  assert.ok(label);
  assert.deepEqual(label.start, [20, 40], 'page rotation and UserUnit are not prematurely applied to PDF coordinates');
  assert.equal(label.end[1], 40);
  assert.ok(label.end[0] > 20 && label.end[0] < 60);
  assert.match(result.page.pdfSha256, /^[a-f0-9]{64}$/);
});

test('embedded Polish Unicode text is decoded through the original PDF ToUnicode map', async () => {
  // Give the mapped glyph a real Helvetica advance. A control character (01)
  // has none, and PDF.js may discard it before consulting the Unicode map.
  const mappings = Array.from({ length: 95 }, (_, i) => {
    const code = i + 32, unicode = code === 83 ? 0x15b : code;
    return `<${code.toString(16).padStart(2, '0')}> <${unicode.toString(16).padStart(4, '0')}>`;
  });
  const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Labels def /CMapType 2 def\n1 begincodespacerange <00> <FF> endcodespacerange\n${mappings.length} beginbfchar\n${mappings.join('\n')}\nendbfchar\nendcmap CMapName currentdict /CMap defineresource pop end end\n`;
  const source = controlledPdf('BT /F1 6 Tf 20 40 Td (Sciana 20 cm) Tj ET\n',
    '/Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 6 0 R >> >>', [pdfStream('', cmap)]);
  const result = await runPdfJob(await backend(), source, { kind: 'text', request: { pageNumber: 1 } });
  assert.equal(result.kind, 'text');
  if (result.kind === 'text') assert.deepEqual(result.page.spans.map(span => span.text), ['ściana 20 cm']);
});

test('text extraction refuses oversized runs and cancellation without producing partial success', async () => {
  const engine = await backend();
  // Keep the entire run inside the CropBox; off-page text is culled by PDF.js.
  const source = controlledPdf(`BT /F1 .01 Tf 20 40 Td (${'x'.repeat(5000)}) Tj ET\n`, font);
  await assert.rejects(runPdfJob(engine, source, { kind: 'text', request: { pageNumber: 1 } }), /text extraction budget/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(runPdfJob(engine, controlledPdf(), { kind: 'text', request: { pageNumber: 1 } }, { signal: controller.signal }), /cancelled/);
});

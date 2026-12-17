/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectVectorWalls, drawingKind, type VectorInput } from './vector-walls';
import type { PdfFidelityReport } from '@/lib/appearance/pdf/vector-types';

const input: VectorInput = {
  width: 100, height: 50, widthMetres: 10, heightMetres: 5, minLength: 0.8, minThickness: 0.06,
  maxThickness: 0.6, paths: [], limit: 200,
};
function path(commands: number[], operatorOrdinal = 1): VectorInput['paths'][number] {
  return { operatorOrdinal, paint: 'stroke', commands, dashClosure: null, state: {
    modelMetresFromPath: [0.01, 0, 0, 0.01, 0, 0], fillRgb: [0, 0, 0], strokeRgb: [0, 0, 0],
    lineWidth: 1, lineCap: 0, lineJoin: 0, miterLimit: 10, dashLengths: [], dashPhase: 0,
  } };
}

test('independent CAD faces measure 13 cm below two raster pixels, without depending on display resolution', () => {
  const paths = [path([0, 120, 213, 1, 980, 213]), path([0, 950, 200, 1, 100, 200], 2)];
  for (const width of [100, 2431]) {
    const { walls } = detectVectorWalls({ ...input, paths, width });
    assert.equal(walls.length, 1);
    assert.equal(Math.round(walls[0].thickness * 100), 13);
    assert.ok(Math.abs(walls[0].a[0] / width - 0.12) < 1e-8);
    assert.ok(Math.abs(walls[0].a[1] - 29.35) < 1e-8);
  }
});
test('a rotated and cropped wide CAD stroke retains its perpendicular pen width and slope', () => {
  const line = path([0, 0, 0, 1, 500, 0]);
  line.state.modelMetresFromPath = [0.02, -0.01, 0.01, 0.02, -1, 5];
  line.state.lineWidth = 10;
  const { walls } = detectVectorWalls({ ...input, paths: [line] });
  assert.equal(walls.length, 1);
  assert.deepEqual(walls[0].a, [0, 5]);
  assert.deepEqual(walls[0].b, [90, 50]);
  assert.ok(Math.abs(walls[0].thickness - Math.sqrt(0.05)) < 1e-8);
});
test('filled CAD strip with implicit closing edge, dashed grids and swing arcs', () => {
  const strip = path([0, 100, 10, 1, 125, 10, 1, 125, 420, 1, 100, 420]);
  strip.paint = 'fill';
  const grids = path([0, 400, 0, 1, 400, 450, 0, 420, 0, 1, 420, 450]);
  grids.state.dashLengths = [3, 5];
  const arc = path([0, 0, 150, 2, 20, 200, 175, 200, 200, 150]);
  arc.state.lineWidth = 15;
  const { walls } = detectVectorWalls({ ...input, paths: [strip, grids, arc] });
  assert.equal(walls.length, 1);
  assert.equal(walls[0].thickness, 0.25);
  assert.equal(walls[0].a[0], 11.25);
});
test('only significant visible image content triggers scan analysis alongside CAD paths', () => {
  const fidelity: PdfFidelityReport = { sha256: 'sheet', algorithm: 'ifclite-pdf-fidelity-v1',
    exact: false, rasterOnly: false, convertiblePaths: 12, omittedPaints: 1,
    summary: [{ kind: 'image', count: 1, visibleCount: 1, bboxPdf: [0, 0, 5, 6] }], omissions: [], omissionsTruncated: false };
  const kind = () => drawingKind({ fidelity, pageClipPdf: [0, 0, 100, 50] });
  assert.equal(kind(), 'vector');
  fidelity.summary[0].bboxPdf = [0, 0, 80, 35];
  assert.equal(kind(), 'mixed');
  fidelity.convertiblePaths = 0;
  assert.equal(kind(), 'raster');
});

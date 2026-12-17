/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { appearanceAssets } from '@/lib/appearance/model-assets';
import { ensureMutationAuthoringRuntime } from '@/store/slices/mutationSlice.entry';
import { MAX_DETECTED_WALLS, resolveWallTarget } from './commit-walls';
import type { DetectedWall, DetectionInput, detectWalls } from './detect-walls';
import { requestAnalysis } from './local-analysis';
import { proposalsFromPixels } from './review-geometry';
import { supplementProposals } from './supplement-proposals';
import { drawingKind, type VectorInput } from './vector-walls';
import { checkPdfReferenceVectors } from '@/lib/appearance/pdf/prepare-reference-annotation';
import { exportDraft } from './review-drafts';

export type DetectionSettings = Pick<DetectionInput, 'minLength' | 'minThickness' | 'maxThickness' | 'threshold'> & {
  ai: boolean; device?: 'auto' | 'cpu' | 'gpu';
};
export const defaults: DetectionSettings = { minLength: 0.8, minThickness: 0.06, maxThickness: 0.75, threshold: 165, ai: false };
export type PlanAnalysis = {
  target: ReturnType<typeof resolveWallTarget>;
  canvas: HTMLCanvasElement;
  method: 'draft' | 'vector' | 'mixed' | 'raster' | 'ai';
  proposals: ReturnType<typeof proposalsFromPixels>;
  metresPerPixel: number;
  truncated: boolean;
  warnings: string[];
};

function runDetector(input: DetectionInput | VectorInput, signal: AbortSignal) {
  const worker = new Worker(new URL('./detect-walls.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<ReturnType<typeof detectWalls>>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    worker.onmessage = (event: MessageEvent<ReturnType<typeof detectWalls>>) => resolve(event.data);
    worker.onerror = event => reject(new Error(event.message || 'Wall recognition failed.'));
    worker.onmessageerror = () => reject(new Error('Could not read the wall proposals.'));
    worker.postMessage(input, 'rgba' in input ? [input.rgba.buffer] : []);
  }).finally(() => worker.terminate());
}

/** Copy the exact registered page, never the currently open page in the PDF picker. */
async function readRaster(assetId: string, signal: AbortSignal) {
  const owner = { kind: 'draft' as const, id: 'wall-review:' + crypto.randomUUID() };
  appearanceAssets.retain(assetId, owner);
  try {
    const bitmap = await appearanceAssets.decode(assetId, owner, signal);
    signal.throwIfAborted();
    const scale = Math.min(1, 3072 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Cannot open this drawing for analysis.');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    appearanceAssets.releaseOwner(owner);
  }
}

export async function prepareReference(id: string, signal: AbortSignal): Promise<PlanAnalysis> {
  await ensureMutationAuthoringRuntime();
  signal.throwIfAborted();
  const target = resolveWallTarget(id);
  const canvas = await readRaster(target.reference.assetId, signal);
  signal.throwIfAborted();
  return { target, canvas, proposals: [], method: 'draft', metresPerPixel: target.widthMetres / canvas.width, truncated: false, warnings: [] };
}

async function nativeDrawing(id: string, analysis: PlanAnalysis, settings: DetectionSettings, signal: AbortSignal) {
  const { target, canvas } = analysis;
  if (!target.reference.pdf) return;
  const check = await checkPdfReferenceVectors(id, { toleranceMetres: 0.001, signal });
  try {
    const kind = drawingKind(check.prepared);
    if (kind === 'raster') return;
    const result = await runDetector({
      paths: check.prepared.paths, widthMetres: target.widthMetres, heightMetres: target.heightMetres,
      width: canvas.width, height: canvas.height, limit: MAX_DETECTED_WALLS, ...settings,
    }, signal);
    check.validate();
    return { ...result, kind };
  } finally { check.dispose(); }
}

function overlapsNative(run: DetectedWall, vector: DetectedWall, scale: number) {
  const axis = run.a[0] === run.b[0] ? 1 : 0, cross = 1 - axis;
  if (Math.abs(vector.a[cross] - vector.b[cross]) * scale > 0.02 ||
      Math.abs(run.a[cross] - vector.a[cross]) * scale > (run.thickness + vector.thickness) / 2) return false;
  const low = (w: DetectedWall) => Math.min(w.a[axis], w.b[axis]);
  const high = (w: DetectedWall) => Math.max(w.a[axis], w.b[axis]);
  return Math.min(high(run), high(vector)) - Math.max(low(run), low(vector)) >=
    0.5 * Math.min(high(run) - low(run), high(vector) - low(vector));
}

export async function analyseReference(id: string, settings: DetectionSettings, signal: AbortSignal, ignoreDraft = false): Promise<PlanAnalysis> {
  const analysis = await prepareReference(id, signal);
  const { canvas, target, metresPerPixel, warnings } = analysis;
  const { width, height } = canvas;
  if (!ignoreDraft) {
    try {
      const saved = exportDraft(target.reference);
      if (saved) return { ...analysis, proposals: [...saved.state.walls] };
    } catch (error) {
      console.warn('[Wall review] Unable to load the previous drawing. Running detection again.', error);
    }
  }
  let native: Awaited<ReturnType<typeof nativeDrawing>>;
  try {
    native = await nativeDrawing(id, analysis, settings, signal);
  } catch (error) {
    signal.throwIfAborted();
    warnings.push('Could not inspect PDF paths. Using the placed image. ' + (error instanceof Error ? error.message : String(error)));
  }
  signal.throwIfAborted();
  if (native?.kind === 'vector') {
    // The bitmap is only a display/OCR source. Do not re-measure CAD linework
    // at screen resolution, even when no path met the supplied criteria.
    return { ...analysis, method: 'vector', truncated: native.truncated,
      proposals: proposalsFromPixels(native.walls, canvas, target) };
  }
  if (Math.abs(target.heightMetres / height / metresPerPixel - 1) > 0.02) {
    throw new Error('The image is stretched. Calibrate with the original proportions to read wall thickness.');
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot read this drawing.');
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const { minLength, minThickness, maxThickness } = settings;
  const pixels = settings.ai ? rgba.slice().buffer : undefined;
  let { walls, truncated } = await runDetector({ rgba, width, height, metresPerPixel, ...settings }, signal);
  signal.throwIfAborted();
  if (pixels) {
    const params = new URLSearchParams();
    params.set('device', settings.device ?? 'auto');
    for (const [k, v] of Object.entries({ width, height, metresPerPixel, minLength, minThickness, maxThickness })) params.set(k, String(v));
    const ai = await requestAnalysis<{walls: DetectedWall[]; warnings: string[]; truncated: boolean}>('ai?' + params, pixels, signal);
    warnings.push(...ai.warnings);
    walls = supplementProposals(walls, ai.walls, metresPerPixel);
    truncated ||= ai.truncated;
  }
  if (native) {
    walls = [...native.walls, ...walls.filter(run => !native.walls.some(v => overlapsNative(run, v, metresPerPixel)))];
    truncated ||= native.truncated;
  }
  const proposals = proposalsFromPixels(walls.slice(0, MAX_DETECTED_WALLS), canvas, target);
  return { ...analysis, proposals, truncated: truncated || walls.length > MAX_DETECTED_WALLS,
    method: native ? 'mixed' : pixels ? 'ai' : 'raster' };
}

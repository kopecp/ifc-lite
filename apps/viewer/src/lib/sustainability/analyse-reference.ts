/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { appearanceAssets } from '@/lib/appearance/model-assets';
import { ensureMutationAuthoringRuntime } from '@/store/slices/mutationSlice.entry';
import { MAX_DETECTED_WALLS, resolveWallTarget } from './commit-walls';
import type { DetectedWall, DetectionInput, detectWalls } from './detect-walls';
import { requestAnalysis } from './local-analysis';
import { proposalsFromPixels } from './review-geometry';
import { exportDraft } from './review-drafts';

export type DetectionSettings = Pick<DetectionInput, 'minLength' | 'minThickness' | 'maxThickness' | 'threshold'> & {
  ai: boolean; device?: 'auto' | 'cpu' | 'gpu';
};
export const defaults: DetectionSettings = { minLength: 0.8, minThickness: 0.06, maxThickness: 0.6, threshold: 165, ai: false };
export type PlanAnalysis = Awaited<ReturnType<typeof analyseReference>>;

function runDetector(input: DetectionInput, signal: AbortSignal) {
  const worker = new Worker(new URL('./detect-walls.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<ReturnType<typeof detectWalls>>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    worker.onmessage = (event: MessageEvent<ReturnType<typeof detectWalls>>) => resolve(event.data);
    worker.onerror = event => reject(new Error(event.message || 'Wall recognition failed.'));
    worker.onmessageerror = () => reject(new Error('Could not read the wall proposals.'));
    worker.postMessage(input, [input.rgba.buffer]);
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
    return { canvas, rgba: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
  } finally {
    appearanceAssets.releaseOwner(owner);
  }
}

export async function analyseReference(id: string, settings: DetectionSettings, signal: AbortSignal, ignoreDraft = false) {
  await ensureMutationAuthoringRuntime();
  signal.throwIfAborted();
  const target = resolveWallTarget(id);
  const { canvas, rgba } = await readRaster(target.reference.assetId, signal);
  signal.throwIfAborted();
  const { width, height } = canvas;
  const metresPerPixel = target.widthMetres / width;
  if (!ignoreDraft) {
    try {
      const saved = exportDraft(target.reference);
      if (saved) return { target, canvas, proposals: [...saved.state.walls], truncated: false, metresPerPixel, warnings: [] as string[] };
    } catch (error) {
      console.warn('[Wall review] Unable to load the previous drawing. Running detection again.', error);
    }
  }
  if (Math.abs(target.heightMetres / height / metresPerPixel - 1) > 0.02) {
    throw new Error('The image is stretched. Calibrate with the original proportions to read wall thickness.');
  }
  const { minLength, minThickness, maxThickness } = settings;
  const input = { rgba, width, height, metresPerPixel, ...settings };
  // The worker transfers the raster buffer. Only copy it when AI was explicitly requested.
  const pixels = settings.ai ? rgba.slice().buffer : undefined;
  const local = await runDetector(input, signal);
  signal.throwIfAborted();
  const warnings: string[] = [];
  let { walls, truncated } = local;
  if (pixels) {
    const params = new URLSearchParams();
    params.set('device', settings.device ?? 'auto');
    for (const [k, v] of Object.entries({ width, height, metresPerPixel, minLength, minThickness, maxThickness })) params.set(k, String(v));
    const ai = await requestAnalysis<{walls: DetectedWall[]; warnings: string[]; truncated: boolean}>('ai?' + params, pixels, signal);
    warnings.push(...ai.warnings);
    walls = supplementProposals(local.walls, ai.walls, metresPerPixel);
    truncated ||= ai.truncated || walls.length > MAX_DETECTED_WALLS;
  }
  const proposals = proposalsFromPixels(walls.slice(0, MAX_DETECTED_WALLS), canvas, target);
  return { target, canvas, proposals, truncated, metresPerPixel, warnings };
}

/** Preserve measured edges when a detector box duplicates an existing run. */
export function supplementProposals(measured: DetectedWall[], boxes: DetectedWall[], scale: number) {
  const walls = [...measured];
  for (const box of boxes) {
    const axis = box.a[0] === box.b[0] ? 1 : 0, cross = 1 - axis;
    const low = (w: DetectedWall) => Math.min(w.a[axis], w.b[axis]);
    const high = (w: DetectedWall) => Math.max(w.a[axis], w.b[axis]);
    if (!walls.some(w => w.a[cross] === w.b[cross] &&
      Math.abs(box.a[cross] - w.a[cross]) * scale <= Math.max(box.thickness, w.thickness) * 0.55 &&
      Math.min(high(box), high(w)) - Math.max(low(box), low(w)) >= 0.6 * Math.min(high(w) - low(w), high(box) - low(box)))) {
      walls.push(box);
      if (walls.length > MAX_DETECTED_WALLS) break;
    }
  }
  return walls;
}

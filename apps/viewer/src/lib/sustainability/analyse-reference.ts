/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { appearanceAssets } from '@/lib/appearance/model-assets';
import { ensureMutationAuthoringRuntime } from '@/store/slices/mutationSlice.entry';
import { resolveWallTarget } from './commit-walls';
import type { DetectionInput, detectWalls } from './detect-walls';
import { proposalsFromPixels } from './review-geometry';

export type DetectionSettings = Pick<DetectionInput, 'minLength' | 'minThickness' | 'maxThickness' | 'threshold'>;
export const defaults: DetectionSettings = { minLength: 0.8, minThickness: 0.06, maxThickness: 0.6, threshold: 165 };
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

export async function analyseReference(id: string, settings: DetectionSettings, signal: AbortSignal) {
  await ensureMutationAuthoringRuntime();
  signal.throwIfAborted();
  const target = resolveWallTarget(id);
  const { canvas, rgba } = await readRaster(target.reference.assetId, signal);
  signal.throwIfAborted();
  const { width, height } = canvas;
  const metresPerPixel = target.widthMetres / width;
  if (Math.abs(target.heightMetres / height / metresPerPixel - 1) > 0.02) {
    throw new Error('The image is stretched. Calibrate with the original proportions to read wall thickness.');
  }
  const { walls, truncated } = await runDetector({ rgba, width, height, metresPerPixel, ...settings }, signal);
  signal.throwIfAborted();
  return { target, canvas, proposals: proposalsFromPixels(walls, canvas, target), truncated, metresPerPixel };
}

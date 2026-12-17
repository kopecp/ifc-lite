/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { PlanAnalysis } from './analyse-reference';
import { requestAnalysis } from './local-analysis';
import { associatePlanText, embeddedPlanText } from './wall-labels';

export interface PlanText {
  text: string;
  start: readonly [number, number];
  end: readonly [number, number];
  height: number;
  thicknessMetres?: number;
  wallIndex?: number;
  source: 'pdf' | 'ocr';
}
export async function readPlanText(analysis: PlanAnalysis, signal: AbortSignal, ocr: boolean): Promise<readonly PlanText[]> {
  const { target: { reference }, proposals, canvas } = analysis;
  if (!ocr) return associatePlanText(reference, proposals, await embeddedPlanText(reference, signal));
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot read the drawing.');
  const labels = await requestAnalysis<PlanText[]>(`ocr?width=${width}&height=${height}`,
    ctx.getImageData(0, 0, width, height).data.buffer, signal);
  signal.throwIfAborted();
  return associatePlanText(reference, proposals, labels);
}

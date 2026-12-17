/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { requestAnalysis } from '@/lib/sustainability/local-analysis';
import { resolve as t } from '@/i18n/registry';
import type { CfdResult, CfdSource } from './types';
import { encodeCfdSource } from './transport';

export async function buildCfdShell(source: CfdSource, signal: AbortSignal): Promise<CfdResult> {
  // Blob uploads avoid Chromium's inspector duplicating the entire binary
  // request as a string when DevTools or a test session observes the page.
  const body = new Blob([encodeCfdSource(source)], { type: 'application/octet-stream' });
  const result = await requestAnalysis<CfdResult>('cfd', body, signal);
  const numbers = (value: unknown): value is number[] => Array.isArray(value)
    && value.every(n => typeof n === 'number' && Number.isFinite(n));
  if (!result || result.version !== 1 || !numbers(result.positions) || result.positions.length % 3
    || !numbers(result.indices) || !result.indices.length || result.indices.length % 3
    || result.indices.some(i => !Number.isInteger(i) || i < 0 || i >= result.positions.length / 3)
    || !numbers(result.origin) || result.origin.length !== 3 || !result.diagnostics
    || result.diagnostics.algorithm !== 'planar-envelope'
    || !Number.isFinite(result.diagnostics.minimumPlaneArea)
    || typeof result.diagnostics.automaticPlaneArea !== 'boolean'
    || result.diagnostics.outputTriangles !== result.indices.length / 3
    || result.diagnostics.outputVertices !== result.positions.length / 3
    || !result.diagnostics.excludedClasses || typeof result.diagnostics.excludedClasses !== 'object'
    || typeof result.diagnostics.watertight !== 'boolean'
    || !Array.isArray(result.diagnostics.warnings) || result.diagnostics.warnings.some(w => typeof w !== 'string')) {
    throw new Error(t('cfd.invalidResult'));
  }
  for (const key of ['volume', 'area', 'outputTriangles', 'components', 'boundaryEdges', 'nonManifoldEdges',
    'nonManifoldVertices', 'degenerateTriangles', 'orientationErrors'] as const) {
    if (!Number.isFinite(result.diagnostics[key]) || result.diagnostics[key] < 0) throw new Error(t('cfd.invalidResult'));
  }
  return result;
}

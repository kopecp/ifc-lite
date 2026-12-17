/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { requestAnalysis } from '@/lib/sustainability/local-analysis';
import { resolve as t } from '@/i18n/registry';
import type { CfdEdge, CfdMeshEdit, CfdProposal, CfdResult, CfdSource } from './types';
import { encodeCfdSource } from './transport';

function send<T>(source: CfdSource | CfdMeshEdit, signal: AbortSignal) {
  // Blob uploads avoid Chromium's inspector duplicating the entire binary
  // request as a string when DevTools or a test session observes the page.
  const body = new Blob([encodeCfdSource(source)], { type: 'application/octet-stream' });
  return requestAnalysis<T>('cfd', body, signal);
}

export async function buildCfdShell(source: CfdSource, signal: AbortSignal): Promise<CfdResult> {
  return validate(await send<CfdResult>(source, signal), source, 0);
}

export async function proposePatch(mesh: CfdResult, edges: CfdEdge[], selectedOnly: boolean, signal: AbortSignal) {
  const plan = await send<CfdProposal>({ ...mesh, operation: 'propose', edges, selectedOnly }, signal);
  const validIds = (ids: number[], limit: number) => Array.isArray(ids)
    && ids.every(id => Number.isInteger(id) && id >= 0 && id < limit);
  if (!plan || !['boundary', 'through', 'bridge', 'sheet'].includes(plan.kind)
    || !validIds(plan.indices, mesh.positions.length / 3) || !plan.indices.length || plan.indices.length % 3
    || !validIds(plan.removedTriangles, mesh.indices.length / 3)) throw new Error(t('cfd.invalidResult'));
  return plan;
}

export async function applyPatch(source: CfdSource, mesh: CfdResult, edges: CfdEdge[], selectedOnly: boolean, signal: AbortSignal) {
  const edited = await send<CfdResult>({ ...mesh, operation: 'repair', edges, selectedOnly }, signal);
  return validate(edited, source, (mesh.diagnostics.manualRepairs ?? 0) + 1);
}

function validate(result: CfdResult, source: CfdSource, manualRepairs: number) {
  if (result?.diagnostics && result.diagnostics.algorithm !== 'exterior-3d') throw new Error(t('cfd.outdatedService'));
  const numbers = (value: unknown): value is number[] => Array.isArray(value)
    && value.every(n => typeof n === 'number' && Number.isFinite(n));
  const count = (value: number) => Number.isSafeInteger(value) && value >= 0;
  if (!result || result.version !== 1 || !numbers(result.positions) || result.positions.length % 3
    || !numbers(result.indices) || !result.indices.length || result.indices.length % 3
    || result.indices.some(i => !Number.isInteger(i) || i < 0 || i >= result.positions.length / 3)
    || !numbers(result.origin) || result.origin.length !== 3 || !result.diagnostics
    || result.origin.some((value, i) => value !== source.origin[i])
    || (result.diagnostics.manualRepairs ?? 0) !== manualRepairs
    || result.diagnostics.filterDetails !== source.filterDetails
    || result.diagnostics.units !== 'm' || result.diagnostics.axes !== 'IFC Z-up'
    || !Number.isFinite(result.diagnostics.gapTolerance) || result.diagnostics.gapTolerance !== source.gapTolerance
    || result.diagnostics.gapTolerance < 0 || result.diagnostics.gapTolerance > 2
    || typeof result.diagnostics.sealOpenings !== 'boolean' || result.diagnostics.sealOpenings !== source.sealOpenings
    || !['source-faces', 'exposed-components', 'exposed-panels', 'split-faces'].includes(result.diagnostics.extraction)
    || (result.diagnostics.occludedTriangles !== undefined && !count(result.diagnostics.occludedTriangles))
    || (result.diagnostics.cleanedAtRepair !== undefined && !count(result.diagnostics.cleanedAtRepair))
    || (!source.sealOpenings && result.diagnostics.sealedOpenings !== 0)
    || result.diagnostics.inputTriangles !== source.indices.length / 3
    || result.diagnostics.outputTriangles !== result.indices.length / 3
    || result.diagnostics.outputVertices !== result.positions.length / 3
    || !Number.isFinite(result.diagnostics.volume)
    || !Number.isFinite(result.diagnostics.area) || result.diagnostics.area < 0
    || !result.diagnostics.excludedClasses || typeof result.diagnostics.excludedClasses !== 'object'
    || Array.isArray(result.diagnostics.excludedClasses) || !Object.values(result.diagnostics.excludedClasses).every(count)
    || typeof result.diagnostics.watertight !== 'boolean'
    || !Array.isArray(result.diagnostics.warnings) || result.diagnostics.warnings.some(w => typeof w !== 'string')) {
    throw new Error(t('cfd.invalidResult'));
  }
  for (const key of ['sealedOpenings', 'patchedHoles', 'selfIntersections', 'excludedTriangles', 'components',
    'boundaryEdges', 'nonManifoldEdges', 'nonManifoldVertices', 'degenerateTriangles', 'orientationErrors'] as const) {
    if (!count(result.diagnostics[key])) throw new Error(t('cfd.invalidResult'));
  }
  return result;
}

export async function cleanPreview(source: CfdSource, mesh: CfdResult, signal: AbortSignal) {
  const edited = await send<CfdResult>({ ...mesh, operation: 'clean' }, signal);
  const count = mesh.diagnostics.manualRepairs ?? 0;
  const result = validate(edited, source, count);
  if (result.diagnostics.cleanedAtRepair !== count || result.diagnostics.extraction === 'exposed-components') {
    throw new Error(t('cfd.invalidResult'));
  }
  return result;
}

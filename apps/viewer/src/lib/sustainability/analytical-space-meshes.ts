/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { effectiveMetadataRecord } from '@ifc-lite/parser';
import { iterateEffectiveEntityIds } from '@ifc-lite/mutations';
import type { ViewerState } from '@/store';
import { getModelLengthUnitScale } from '@/lib/length-unit-scale';
import { resolve as t } from '@/i18n/registry';
import { meshPointReader } from './analytical-frame';
import type { SpaceMesh } from './analytical-model';

const boundaries = ['IFCRELSPACEBOUNDARY', 'IFCRELSPACEBOUNDARY1STLEVEL', 'IFCRELSPACEBOUNDARY2NDLEVEL'];
const referenceId = (value: unknown) => Number(typeof value === 'string' ? value.replace(/^#/, '') : value);
const numberValue = (value: unknown) =>
  Number(value && typeof value === 'object' && 'real' in value ? value.real : value);

interface Opening {
  kind: 'Door' | 'Window';
  width: number;
  height: number;
  min: number[];
  max: number[];
  owners: Set<number>;
}

/** Faceted IfcSpace support, notably Archicad BReps with no room extrusion.
 * Use already loaded, placed triangles. Other model classes and other IFCs
 * cannot contribute geometry. Every room still has to pass the solid checks. */
export function collectSpaceMeshes(s: ViewerState, modelId: string, diagnostics: string[]) {
  const model = s.models.get(modelId), dataStore = model?.ifcDataStore;
  const view = s.mutationViews.get(modelId);
  if (!dataStore || s.pendingMeshEdits || s.pendingMeshRemovals) throw new Error(t('analytical.meshUnavailable'));
  const point = meshPointReader(s, modelId);
  const read = (id: number) => effectiveMetadataRecord(dataStore, id, view);
  const scale = getModelLengthUnitScale(dataStore);
  const spaces = new Map<number, SpaceMesh>();
  for (const { expressId } of iterateEffectiveEntityIds(dataStore, view, ['IFCSPACE'])) {
    if (spaces.size >= 1000) throw new Error(t('analytical.meshCap'));
    const record = read(expressId);
    // IfcSpace.LongName, then Name, then the local STEP id.
    const name = record?.attributes[7] || record?.attributes[2];
    const id = '#' + expressId;
    spaces.set(expressId, { id, name: typeof name === 'string' && name.trim() ? name : id, triangles: [], openings: [] });
  }

  const products = new Map<number, Opening>();
  let relations = 0;
  for (const { expressId } of iterateEffectiveEntityIds(dataStore, view, boundaries)) {
    if (++relations > 100_000) throw new Error(t('analytical.meshCap'));
    const row = read(expressId)?.attributes;
    // RelatedBuildingElement dimensions are used only for the explicitly
    // external RelatingSpace boundary, never the closest unrelated room.
    if (!row || !/^\.?EXTERNAL\.?$/i.test(String(row[8]))) continue;
    const owner = referenceId(row[4]), id = referenceId(row[5]);
    if (!spaces.has(owner) || !Number.isSafeInteger(id) || id <= 0) continue;
    const existing = products.get(id);
    if (existing) { existing.owners.add(owner); continue; }
    const product = read(id);
    if (!product || !/^IFC(DOOR|WINDOW)(STANDARDCASE)?$/i.test(product.type)) continue;
    products.set(id, {
      kind: /^IFCDOOR/i.test(product.type) ? 'Door' : 'Window',
      width: numberValue(product.attributes[9]) * scale,
      height: numberValue(product.attributes[8]) * scale,
      min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], owners: new Set([owner]),
    });
  }

  let total = 0, vertices = 0;
  for (const mesh of model.geometryResult?.meshes ?? []) {
    const ref = s.resolveGlobalIdFromModels(mesh.expressId);
    if (!ref || ref.modelId !== modelId) continue;
    const space = spaces.get(ref.expressId);
    const opening = products.get(ref.expressId);
    if (space) {
      total += mesh.indices.length;
      if (total > 120_000) throw new Error(t('analytical.meshCap'));
      for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
        space.triangles.push([point(mesh, mesh.indices[i]), point(mesh, mesh.indices[i + 1]), point(mesh, mesh.indices[i + 2])]);
      }
    } else if (opening) {
      vertices += mesh.positions.length / 3;
      if (vertices > 5_000_000) throw new Error(t('analytical.meshCap'));
      for (let i = 0; i < mesh.positions.length / 3; i++) {
        const p = point(mesh, i);
        for (let j = 0; j < 3; j++) {
          opening.min[j] = Math.min(opening.min[j], p[j]);
          opening.max[j] = Math.max(opening.max[j], p[j]);
        }
      }
    }
  }

  let skipped = 0;
  for (const [productId, { width, height, min, max, owners, kind }] of products) {
    if (!(width > 0 && height > 0 && min.every(Number.isFinite) && max.every(Number.isFinite))) {
      skipped += owners.size;
      continue;
    }
    const mid = (i: number) => (min[i] + max[i]) / 2;
    for (const id of owners) spaces.get(id)?.openings.push({ id: '#' + productId, width, height, kind, centre: [mid(0), mid(1), mid(2)] });
  }
  const found = [...spaces.values()].filter(space => space.triangles.length);
  if (!found.length) throw new Error(t('analytical.meshUnavailable'));
  if (found.length !== spaces.size) diagnostics.push(t('analytical.meshMissing', { count: spaces.size - found.length }));
  if (skipped) diagnostics.push(t('analytical.boundaryMissing', { count: skipped }));
  return found;
}

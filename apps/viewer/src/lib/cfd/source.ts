/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { GEOM_CLASS_INSTANCED_TYPE } from '@ifc-lite/geometry/geometry-class';
import type { GeometryResult } from '@ifc-lite/geometry';
import { edgeSurvives, RelationshipType } from '@ifc-lite/data';
import type { IfcDataStore } from '@ifc-lite/parser';
import type { MutablePropertyView } from '@ifc-lite/mutations';
import { useViewerStore, type FederatedModel, type ViewerState } from '@/store';
import { toGlobalIdFromModels } from '@/store/globalId';
import { getOpfsAnalysisBacking } from '@/services/opfs-cache/opfs-analysis-backing';
import { resolveExportVisibility } from '@/store/exportVisibility';
import { isMeshTypeVisible } from '@/store/typeVisibilityFilter';
import { effectiveListTypeName } from '@/lib/lists/effective-provider-entities';
import { effectiveMutationRelationships } from '@/sdk/adapters/query-overlay-relations';
import { retypedClasses } from '@/lib/visibility/structural-view';
import { modelIndices } from '@/lib/model-placement/model-indices';
import { placementFor } from '@/lib/model-placement/state';
import { withInstancedMeshes, withReleasedExportGeometry } from '@/utils/instancedExport';
import { hasRetainedShapeOnlyModel, RETAINED_SHAPE_ONLY_REASON } from '@/store/retainedGeometry';
import { hasUnboundedStreamingModel, UNBOUNDED_READ_ONLY_REASON } from '@/store/unboundedStreaming';
import { resolve as t } from '@/i18n/registry';
import type { CfdOptions, CfdSource } from './types';

export interface CfdInput { source: CfdSource; current(state: ViewerState): boolean }
const turn = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** Instant reopen uploads a snapshot directly to the renderer. The empty
 * resident list still has nonzero totals, and released-buffer readback alone
 * would return only the GPU instances, omitting walls, roofs and slabs. */
async function flatGeometry(state: ViewerState, model: FederatedModel): Promise<GeometryResult> {
  const geometry = model.geometryResult;
  if (!geometry) throw new Error(t('cfd.noGeometry'));
  const backing = model.ifcDataStore && getOpfsAnalysisBacking(model.ifcDataStore);
  const resident = geometry.meshes;
  if (model.geometryRestorePending || (!backing && !resident.length && geometry.totalTriangles > 0)) {
    throw new Error(t('cfd.incompleteGeometry'));
  }
  if (!backing) return geometry;
  const cached = await backing.readMeshes();
  const restored = new Set(cached.map(mesh => mesh.expressId));
  for (const row of backing.flatEvidence) {
    if (!restored.has(row.expressId)) throw new Error(t('cfd.incompleteGeometry'));
  }
  if (!resident.length && geometry.totalTriangles > 0 && !cached.length) {
    throw new Error(t('cfd.incompleteGeometry'));
  }
  // A remeshed occurrence supersedes all of its original material parts.
  const edited = new Set(resident.map(mesh => mesh.expressId));
  const meshes: GeometryResult['meshes'] = [];
  for (const mesh of cached) {
    const expressId = toGlobalIdFromModels(state.models, model.id, mesh.expressId);
    if (!edited.has(expressId)) meshes.push(mesh.expressId === expressId ? mesh : { ...mesh, expressId });
  }
  for (const mesh of resident) meshes.push(mesh);
  return { ...geometry, meshes };
}

/** Follow exactly two inverse relationships. A bare opening, two different
 * hosts or a host absent from the selected geometry never authorizes a patch. */
function linkFillingHosts(
  store: IfcDataStore, view: MutablePropertyView | undefined,
  elements: ReadonlyMap<number, number>, fillings: ReadonlyMap<number, CfdSource['parts']>,
) {
  if (!fillings.size) return;
  const overlay = view ? effectiveMutationRelationships(store, view) : undefined;
  const fills = new Map<number, Set<number>>(), voids = new Map<number, Set<number>>();
  for (const rel of overlay?.relationships ?? []) {
    const index = rel.relationshipType === 'IfcRelFillsElement' ? fills
      : rel.relationshipType === 'IfcRelVoidsElement' ? voids : undefined;
    if (!index || rel.related.length !== 1 || rel.relating.length !== 1 || view?.isDeleted(rel.relating[0])) continue;
    const targets = index.get(rel.related[0]) ?? new Set<number>();
    targets.add(rel.relating[0]);
    index.set(rel.related[0], targets);
  }
  const inactive = (rel: number) => Boolean(view?.isDeleted(rel) || overlay?.supersededSourceIds.has(rel));
  const uniqueParent = (id: number, type: RelationshipType, edits: Map<number, Set<number>>) => {
    const parents = edits.get(id) ?? new Set<number>();
    for (const edge of store.relationships?.inverse.getEdges(id, type) ?? []) {
      if (!view?.isDeleted(edge.target) && edgeSurvives(edge, inactive)) parents.add(edge.target);
    }
    return parents.size === 1 ? parents.values().next().value : undefined;
  };
  for (const [filling, parts] of fillings) {
    const opening = uniqueParent(filling, RelationshipType.FillsElement, fills);
    if (opening === undefined || !/^IfcOpening(Element|StandardCase)$/.test(effectiveListTypeName(store, view, opening))) continue;
    const host = uniqueParent(opening, RelationshipType.VoidsElement, voids);
    if (host === undefined || host === filling) continue;
    const hostElementId = elements.get(host);
    if (hostElementId !== undefined) for (const part of parts) part.hostElementId = hostElementId;
  }
}

/** Use the existing export collector, including placed GPU instances/readback.
 * Its output already carries model placement, so no second placement is applied. */
export async function collectCfdInput(options: CfdOptions, signal: AbortSignal): Promise<CfdInput> {
  const state = useViewerStore.getState();
  const selected = new Map(options.modelIds.map(id => [id, state.models.get(id)]));
  const models = new Map([...selected].flatMap(([id, model]) => model ? [[id, model] as const] : []));
  if (!models.size || models.size !== selected.size) throw new Error(t('cfd.chooseModels'));
  if (state.modelPlacement.preview) throw new Error(t('cfd.finishPlacement'));
  if (hasUnboundedStreamingModel(models)) throw new Error(t(UNBOUNDED_READ_ONLY_REASON));
  if (hasRetainedShapeOnlyModel(models)) throw new Error(t(RETAINED_SHAPE_ONLY_REASON));
  const revisions = new Map([...models.keys()].map(id => [id, state.mutationViews.get(id)?.getMutationRevision() ?? 0]));
  const current = (next: ViewerState) => next.modelPlacement === state.modelPlacement
    && next.mutationVersion === state.mutationVersion && next.hiddenEntities === state.hiddenEntities
    && next.isolatedEntities === state.isolatedEntities && next.typeVisibility === state.typeVisibility
    && next.selectedStoreys === state.selectedStoreys
    && next.classFilter === state.classFilter && next.structuralViewMode === state.structuralViewMode
    && next.lensHiddenIds === state.lensHiddenIds
    && [...models].every(([id, model]) => {
      // Writing the local cache replaces the model record in the background.
      // Compare the geometry, identity and visibility used by the collector.
      const active = next.models.get(id);
      return active?.geometryResult === model.geometryResult && active?.ifcDataStore === model.ifcDataStore
        && (next.mutationViews.get(id)?.getMutationRevision() ?? 0) === revisions.get(id)
        && active?.idOffset === model.idOffset && active?.visible === model.visible;
    });
  const checkpoint = () => { signal.throwIfAborted(); if (!current(useViewerStore.getState())) throw new Error(t('cfd.stale')); };
  const source: CfdSource = { version: 1, positions: [], indices: [], origin: [0, 0, 0],
    gapTolerance: options.gapTolerance, sealOpenings: options.sealOpenings, allowWrap: options.allowWrap,
    filterDetails: options.filterDetails ?? true, parts: [], sources: [] };
  let visibilityExcludedTriangles = 0;
  const retyped = retypedClasses(state);
  await withReleasedExportGeometry(async context => {
    for (const [id, model] of models) {
      checkpoint();
      const flat = await flatGeometry(state, model);
      checkpoint();
      const geometry = withInstancedMeshes(flat, { modelId: id, idOffset: model.idOffset,
        maxExpressId: model.maxExpressId, rendererModelIndex: modelIndices.assignedIndex(id) }, context);
      const visibility = options.visibleOnly ? resolveExportVisibility(state, id) : undefined;
      const view = state.mutationViews.get(id);
      const elements = new Map<number, number>(), fillings = new Map<number, CfdSource['parts']>();
      const start = source.indices.length;
      let batches = 0;
      for (const mesh of geometry.meshes) {
        if (++batches % 50 === 0) { await turn(); checkpoint(); }
        if (mesh.geometryClass === GEOM_CLASS_INSTANCED_TYPE || !mesh.indices.length) continue;
        const local = state.resolveGlobalIdInModel(id, mesh.expressId)?.expressId;
        if (local !== undefined && view?.isDeleted(local)) continue;
        // Instanced meshes may not carry their occurrence's class.
        const type = local !== undefined && model.ifcDataStore ? effectiveListTypeName(model.ifcDataStore, view, local) : '';
        const ifcType = type && type !== 'Unknown' ? type : mesh.ifcType ?? 'Unknown';
        if (ifcType === 'IfcSpace' || ifcType === 'IfcOpeningElement' || ifcType === 'IfcOpeningStandardCase') continue;
        if (options.visibleOnly && (!model.visible || !isMeshTypeVisible(mesh, state.typeVisibility, state.structuralViewMode, retyped)
          || visibility?.hiddenGlobalIds.has(mesh.expressId)
          || (visibility?.isolatedGlobalIds != null && !visibility.isolatedGlobalIds.has(mesh.expressId)))) {
          visibilityExcludedTriangles += mesh.indices.length / 3;
          continue;
        }
        const elementId = (local === undefined ? undefined : elements.get(local)) ?? source.parts.length + 1;
        const part = { firstTriangle: source.indices.length / 3, triangleCount: mesh.indices.length / 3, ifcType, elementId };
        source.parts.push(part);
        if (local !== undefined) {
          elements.set(local, elementId);
          if (options.sealOpenings && /^Ifc(Window|Door)(StandardCase)?$/.test(ifcType)) {
            const pieces = fillings.get(local) ?? [];
            pieces.push(part);
            fillings.set(local, pieces);
          }
        }
        const offset = source.positions.length / 3;
        for (let i = 0; i < mesh.positions.length; i += 3) {
          source.positions.push(mesh.positions[i] + (mesh.origin?.[0] ?? 0),
            -(mesh.positions[i + 2] + (mesh.origin?.[2] ?? 0)), mesh.positions[i + 1] + (mesh.origin?.[1] ?? 0));
        }
        for (const index of mesh.indices) source.indices.push(offset + index);
      }
      if (options.visibleOnly && !model.visible) continue;
      if (model.ifcDataStore) linkFillingHosts(model.ifcDataStore, view, elements, fillings);
      const placement = placementFor(state.modelPlacement, id);
      source.sources.push({ id, name: model.name, triangles: (source.indices.length - start) / 3,
        mutationRevision: state.mutationViews.get(id)?.getMutationRevision() ?? 0,
        placement: { translation: [...placement.translation], rotation: { angle: placement.rotation.angle, pivot: [...placement.rotation.pivot] } } });
    }
  }, [...models.keys()]);
  checkpoint();
  if (!source.indices.length) throw new Error(t('cfd.noGeometry'));
  source.visibilityExcludedTriangles = visibilityExcludedTriangles;
  for (let axis = 0; axis < 3; axis++) {
    let min = Infinity;
    for (let i = axis; i < source.positions.length; i += 3) min = Math.min(min, source.positions[i]);
    source.origin[axis] = min;
    for (let i = axis; i < source.positions.length; i += 3) source.positions[i] -= min;
  }
  return { source, current };
}

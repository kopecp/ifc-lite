/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { extractWallSegmentsForStorey, readWallJoinTarget } from '@ifc-lite/create';
import { iterateEffectiveEntityIds } from '@ifc-lite/mutations';
import { IfcQuery } from '@ifc-lite/query';
import { useViewerStore, type ViewerState } from '@/store';
import { toGlobalIdFromModels } from '@/store/globalId';
import { hasRetainedGeometryModel, RETAINED_EXACT_ONLY_REASON } from '@/store/retainedGeometry';
import { hasUnboundedStreamingModel, UNBOUNDED_READ_ONLY_REASON } from '@/store/unboundedStreaming';
import { buildStoreyWorkplane, isWorkplane } from '@/lib/commands/modeling/workplane';
import type { Workplane } from '@/lib/commands/modeling/types';
import { modelStoreys } from '@/lib/commands/modeling/workspace-storeys';
import { entityName, layerSetReader, type LiveModel } from '@/lib/commands/modeling/authored-kinds';
import { readHostedSlide, slideHandlePoint } from '@/lib/commands/modeling/commands/hosted-slide';
import { NoEnergyRoomsError, produceNativeEnergy } from '@/lib/export/native-energy';
import { resolve as t } from '@/i18n/registry';
import type { WallLayer } from './review-geometry';
import type { AnalyticalSource, AnalyticalStorey, AnalyticalWall, Point3 } from './analytical-model';
import { meshPointReader, spaceProfileOrigin, spaceToScene, zUp, type ToScene } from './analytical-frame';
import { collectSpaceMeshes } from './analytical-space-meshes';

export interface AnalyticalOptions {
  modelId: string;
  method: 'spaces' | 'walls' | 'meshes';
  /** null includes every floor of this IFC. */
  storeyIds: readonly number[] | null;
  tolerance: number;
  /** Used only if neither the next level nor actual wall heights are available. */
  defaultHeight: number;
}
export interface AnalyticalInput {
  source: AnalyticalSource;
  diagnostics: string[];
  /** A null mapping means overlaying the other models would be misleading. */
  toScene: ToScene | null;
  current: (s: ViewerState) => boolean;
  selectWall?: (wallId: string) => boolean;
}

export function hasIfcSpaces(s: ViewerState, modelId: string): boolean {
  const store = s.models.get(modelId)?.ifcDataStore;
  return !!store && !iterateEffectiveEntityIds(store, s.mutationViews.get(modelId), ['IFCSPACE']).next().done;
}

function readLayers(model: LiveModel) {
  const layerSetOf = layerSetReader(model);
  const query = model.view ? undefined : new IfcQuery(model.dataStore);
  return (expressId: number): WallLayer[] | undefined => {
    const set = layerSetOf(expressId);
    if (!set?.layers.length) return;
    const groups = model.view?.getForEntity(expressId) ?? query?.entity(expressId).properties();
    const recorded = groups?.find(group => group.name === 'IfcLite_WallLayers')?.properties;
    return set.layers.map(({ thickness, materialId }, i) => {
      const name = materialId ? entityName(model, materialId) : '';
      const property = (suffix: string) => recorded?.find(p => p.name === 'Layer' + (i + 1) + suffix)?.value;
      const lambda = Number(property('Conductivity'));
      // A replacement in the material inspector can leave old thermal metadata.
      const current = property('Name') === name && Math.abs(Number(property('Thickness')) - thickness) < 1e-6;
      return { name: name || t('analytical.unnamed', { n: i + 1 }), thickness,
        conductivity: current && Number.isFinite(lambda) && lambda > 0 ? lambda : undefined };
    });
  };
}

const turn = () => new Promise<void>(resolve => setTimeout(resolve, 0));
const wallLimit = 5000;
type Host = { wall: AnalyticalWall; plane: Workplane; storeyId: number };

async function attachOpenings(s: ViewerState, modelId: string, model: LiveModel, hosts: Map<number, Host>,
  diagnostics: string[], checkpoint: () => void) {
  let skipped = 0, count = 0;
  const types = ['IFCDOOR', 'IFCDOORSTANDARDCASE', 'IFCWINDOW', 'IFCWINDOWSTANDARDCASE'];
  for (const { expressId, type } of iterateEffectiveEntityIds(model.dataStore, model.view, types)) {
    if (++count > wallLimit) throw new Error(t('analytical.tooManyFills', { limit: wallLimit }));
    if (count % 50 === 0) { await turn(); checkpoint(); }
    const cut = readHostedSlide(s, modelId, expressId);
    if (!cut) { skipped++; continue; }
    const host = hosts.get(cut.host.expressId);
    if (!host) continue;
    const [x, y] = slideHandlePoint(cut, cut.offset);
    const z = cut.host.origin[2] + (cut.up[0] + cut.up[1]) / 2;
    const centre = zUp(host.plane.localToRender([x, y, z]));
    const width = cut.along[1] - cut.along[0], height = cut.up[1] - cut.up[0];
    if (!(width > 0 && height > 0 && centre.every(Number.isFinite))) { skipped++; continue; }
    host.wall.openings = [...host.wall.openings ?? [], { kind: type.startsWith('IFCDOOR') ? 'Door' : 'Window', centre, width, height }];
  }
  if (skipped) diagnostics.push(t('analytical.skippedFills', { n: skipped }));
}

function shadeTriangles(s: ViewerState, modelId: string, diagnostics: string[]) {
  const read = meshPointReader(s, modelId), result: Point3[][] = [];
  const model = s.models.get(modelId);
  for (const mesh of model?.geometryResult?.meshes ?? []) {
    if (mesh.ifcType !== 'IfcShadingDevice') continue;
    const ref = s.resolveGlobalIdFromModels(mesh.expressId);
    if (ref?.modelId !== modelId || s.mutationViews.get(modelId)?.isDeleted(ref.expressId)) continue;
    const { indices } = mesh;
    for (let i = 0; i + 2 < indices.length; i += 3) {
      if (result.length >= 2500) {
        diagnostics.push(t('analytical.tooManyShades'));
        return [];
      }
      result.push([read(mesh, indices[i]), read(mesh, indices[i + 1]), read(mesh, indices[i + 2])]);
    }
  }
  return result;
}

async function fromWalls(s: ViewerState, model: LiveModel, options: AnalyticalOptions, diagnostics: string[], checkpoint: () => void) {
  const { modelId, storeyIds, defaultHeight } = options;
  const storeys: AnalyticalStorey[] = [];
  const hosts = new Map<number, Host>();
  const layers = readLayers(model), floors = modelStoreys(s, modelId);
  let count = 0;
  for (const [i, floor] of floors.entries()) {
    if (storeyIds && !storeyIds.includes(floor.expressId)) continue;
    await turn(); checkpoint();
    const plane = buildStoreyWorkplane(s, modelId, floor.expressId, 0);
    if (!isWorkplane(plane)) throw new Error(floor.name + ' · ' + plane.refused);
    const data = extractWallSegmentsForStorey(model.dataStore, floor.expressId, model.view ?? undefined);
    const { segments, contributingWallIds, wallThicknesses, lengthUnitScale, skipped } = data;
    if (skipped.length) diagnostics.push(t('analytical.skippedWalls', {
      floor: floor.name, n: skipped.length, ids: skipped.slice(0, 10).map(w => '#' + w.wallId).join(', '),
    }));
    if (!segments.length) {
      diagnostics.push(t('analytical.emptyFloor', { floor: floor.name }));
      continue;
    }
    const next = floors[i + 1]?.elevation - floor.elevation;
    const elevation = zUp(plane.plane.origin)[2];
    const xy = ([x, y]: readonly [number, number]) => {
      const point = zUp(plane.localToRender([x, y, 0]));
      return [point[0], point[1]] as const;
    };
    const walls: AnalyticalWall[] = [];
    let top = 0;
    for (const [j, { a, b }] of segments.entries()) {
      if (++count > wallLimit) throw new Error(t('analytical.tooManyWalls', { limit: wallLimit }));
      if (count % 50 === 0) { await turn(); checkpoint(); }
      const id = contributingWallIds[j];
      const read = readWallJoinTarget(model.dataStore, model.view, id, lengthUnitScale);
      const height = read && Number.isFinite(read.height) && read.height > 0 ? read.height : undefined;
      if (height) top = Math.max(top, height);
      const wall = { id: '#' + id, a: xy(a), b: xy(b), thickness: wallThicknesses[j], height, layers: layers(id) };
      hosts.set(id, { plane, wall, storeyId: floor.expressId });
      walls.push(wall);
    }
    const height = next > 0.1 ? next : top || defaultHeight;
    if (!(next > 0.1) && !top) diagnostics.push(t('analytical.defaultHeightUsed', { floor: floor.name, height }));
    storeys.push({ name: floor.name, elevation, height, walls });
  }
  if (!storeys.length) throw new Error([t('analytical.noWalls'), ...diagnostics].join(' '));
  await attachOpenings(s, modelId, model, hosts, diagnostics, checkpoint);
  return { storeys, hosts, shades: shadeTriangles(s, modelId, diagnostics) };
}

/** A read-only snapshot of one analytical source. Other loaded files remain
 * available independently as comparison geometry in the preview. */
export async function collectAnalyticalInput(options: AnalyticalOptions, signal: AbortSignal): Promise<AnalyticalInput> {
  const s = useViewerStore.getState(), { modelId, tolerance, method } = options;
  const model = s.models.get(modelId), dataStore = model?.ifcDataStore;
  if (!model || !dataStore) throw new Error(t('analytical.noModel'));
  if (hasUnboundedStreamingModel(s.models)) throw new Error(t(UNBOUNDED_READ_ONLY_REASON));
  if (hasRetainedGeometryModel(s.models)) throw new Error(t(RETAINED_EXACT_ONLY_REASON));
  if (s.modelPlacement.preview) throw new Error(t('analytical.finishPlacement'));
  const revision = s.mutationViews.get(modelId)?.getMutationRevision() ?? 0;
  const current = (state: ViewerState) => state.models.get(modelId)?.ifcDataStore === dataStore
    && state.models.get(modelId)?.geometryResult?.coordinateInfo === model.geometryResult?.coordinateInfo
    && state.modelPlacement === s.modelPlacement && state.appearanceReferences === s.appearanceReferences
    && state.mutationVersion === s.mutationVersion && (state.mutationViews.get(modelId)?.getMutationRevision() ?? 0) === revision;
  const checkpoint = () => {
    signal.throwIfAborted();
    if (!current(useViewerStore.getState())) throw new Error(t('analytical.stale'));
  };
  checkpoint();
  const diagnostics: string[] = [];
  const name = model.name.replace(/\.(ifc|ifcx|ifczip)$/i, '');
  const meshInput = (): AnalyticalInput => {
    checkpoint();
    const spaceMeshes = collectSpaceMeshes(s, modelId, diagnostics);
    const shades = shadeTriangles(s, modelId, diagnostics);
    return { source: { name, tolerance, spaceMeshes, shades, storeys: [] }, toScene: point => point, current, diagnostics };
  };
  if (method === 'meshes') return meshInput();
  if (method === 'spaces') {
    let origin: Point3 | null = null;
    let energy;
    try {
      energy = await produceNativeEnergy(model, 'hbjson', checkpoint, (processor, content) => {
        origin = spaceProfileOrigin(processor, content);
      });
    } catch (error) {
      if (!(error instanceof NoEnergyRoomsError) || !hasIfcSpaces(s, modelId)) throw error;
      diagnostics.push(t('analytical.meshFallback'));
      return meshInput();
    }
    if (energy.hbjsonSkipNote) diagnostics.push(energy.hbjsonSkipNote);
    const toScene = spaceToScene(s, modelId, origin);
    if (!toScene) diagnostics.push(t('analytical.unknownFrame'));
    if (energy.blob.size > 24 * 1024 * 1024) throw new Error(t('analytical.tooLarge'));
    const hbjson: unknown = JSON.parse(await energy.blob.text());
    const count = Array.from(iterateEffectiveEntityIds(dataStore, s.mutationViews.get(modelId), ['IFCSPACE'])).length;
    const exported = new Set<string>();
    if (hbjson && typeof hbjson === 'object' && 'rooms' in hbjson && Array.isArray(hbjson.rooms)) {
      // Rust names each extruded piece R<id> or R<id>_<piece>.
      for (const room of hbjson.rooms) exported.add(String(room.identifier).split('_')[0]);
    }
    if (count > exported.size) diagnostics.push(t('analytical.mixed', { count: count - exported.size }));
    checkpoint();
    return { source: { name, tolerance, hbjson, storeys: [] }, toScene, current, diagnostics };
  }
  const { hosts, ...input } = await fromWalls(s, { dataStore, view: s.mutationViews.get(modelId) }, options, diagnostics, checkpoint);
  checkpoint();
  // Only ids in this capture can drive selection. Recheck the live snapshot
  // because the panel can display the settled state during a concurrent edit.
  const selectWall = (wallId: string) => {
    const state = useViewerStore.getState(), expressId = Number(wallId.slice(1));
    const host = hosts.get(expressId);
    if (!host || host.wall.id !== wallId || !current(state)) return false;
    if (state.session?.modelId === modelId && state.session.storeyId !== host.storeyId) state.setSessionStorey(host.storeyId);
    const rendererId = toGlobalIdFromModels(state.models, modelId, expressId);
    state.clearEntitySelection();
    state.addEntityToSelection({ modelId, expressId });
    state.setSelectedEntityId(rendererId);
    state.setSelectedEntityIds([rendererId]);
    useViewerStore.getState().cameraCallbacks.frameSelection?.();
    return true;
  };
  return { source: { name, tolerance, ...input }, toScene: point => point, current, diagnostics, selectWall };
}

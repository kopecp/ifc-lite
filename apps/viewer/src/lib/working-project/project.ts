/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { MutablePropertyView, restoreOverlay, snapshotOverlay } from '@ifc-lite/mutations';
import type { useIfcLoader } from '@/hooks/useIfcLoader';
import { useViewerStore } from '@/store';
import type { FederatedModel } from '@/store/types';
import { ensureMutationAuthoringRuntime } from '@/store/slices/mutationSlice.entry';
import { modelEditTarget } from '@/store/slices/mutation-modelling-records';
import { completeEntityRemoval } from '@/store/slices/mutation-mesh-stash';
import { syncAuthoredTreeEntry } from '@/store/slices/authoredTreeEntry';
import { requestRemesh } from '@/lib/remesh/remesh-service';
import { placementFor, emptyPlacementState, type ModelPlacement } from '@/lib/model-placement/state';
import { finiteRotation } from '@/lib/model-placement/rotation';
import { assertRenderableTranslation } from '@/lib/model-placement/translation';
import { hasScheduleChangesForModel } from '@/sdk/adapters/export-schedule-splice';
import { saveDrawings, restoreDrawings } from './drawings';
import { digest, isHash, Repository } from './storage';

export type Loader = ReturnType<typeof useIfcLoader>['loadFile'];
export type Access = 'owned' | 'linked' | 'copy';
export interface ProjectModel {
  id: string;
  name: string;
  filename: string;
  source: string;
  access: Access;
  overlay?: string;
  placement: ModelPlacement;
  visible: boolean;
  collapsed: boolean;
  containment: [number, number][];
}
interface Revision {
  version: 1;
  parent: string | null;
  date: string;
  models: ProjectModel[];
  session?: { modelId: string; storeyId: number | null };
  layout: 'plan' | 'split' | '3d' | 'auto';
  drawings: unknown;
}
export interface OpenProject {
  repo?: Repository;
  revision?: string;
  anchor: File;
  missing: ProjectModel[];
}
const get = useViewerStore.getState;
const IFC = /\.(ifc|ifczip)$/i;
const maxOverlay = 64 * 1024 * 1024;
let active: OpenProject | undefined;

// Federation can publish a parsed source without the optional ingest lifecycle.
function ingestReady(model: FederatedModel) {
  return model.loadState === undefined || model.loadState === 'complete';
}

export function currentProject() {
  return active && [...get().models.values()].some(m => m.sourceFile === active?.anchor) ? active : undefined;
}

function available() {
  const s = get();
  if (s.collabRoomId || s.loading || s.modelPlacement.preview) throw new Error('Finish loading, collaboration and placement edits before managing a project.');
  return s;
}

function checkRevision(data: Revision) {
  if (data.version !== 1 || !Array.isArray(data.models) || !data.models.length || data.models.length > 100
    || !['plan', 'split', '3d', 'auto'].includes(data.layout) || data.models[0].access !== 'owned') throw new Error('Invalid project revision.');
  const ids = new Set<string>();
  for (const m of data.models) {
    if (typeof m.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(m.id) || ids.has(m.id)
      || typeof m.name !== 'string' || m.name.length > 512 || !isHash(m.source) || !IFC.test(m.filename)
      || /[\\/:]/.test(m.filename) || typeof m.visible !== 'boolean' || typeof m.collapsed !== 'boolean'
      || !['owned', 'linked', 'copy'].includes(m.access) || !finiteRotation(m.placement.rotation)
      || typeof m.placement.locked !== 'boolean' || (m.overlay !== undefined && (!isHash(m.overlay) || m.access !== 'owned'))
      || !Array.isArray(m.containment) || m.containment.some(pair => !Array.isArray(pair) || pair.length !== 2 || !pair.every(Number.isSafeInteger))) {
      throw new Error('Invalid model or placement in working project.');
    }
    assertRenderableTranslation(m.placement.translation);
    ids.add(m.id);
  }
  if (data.session && (!ids.has(data.session.modelId) || !(data.session.storeyId === null || Number.isSafeInteger(data.session.storeyId)))) {
    throw new Error('Invalid active floor.');
  }
  return data;
}

export async function saveProject(repo: Repository, portable = false) {
  const state = available(), existing = currentProject();
  const parent = repo === existing?.repo ? existing.revision ?? null : null;
  if (await repo.head() !== parent) throw new Error('This folder already contains a different revision. Choose an empty folder.');
  const entries = [...state.models.values()], anchor = entries[0]?.sourceFile;
  if (!anchor || entries[0].projectAccess) throw new Error('Open an editable local IFC as the first model.');
  const checkpoint = () => {
    const current = available();
    if (current.models !== state.models || current.mutationVersion !== state.mutationVersion
      || current.modelPlacement !== state.modelPlacement || current.appearanceReferences !== state.appearanceReferences) {
      throw new Error('The model changed during save. Save again.');
    }
  };
  const models: ProjectModel[] = [];
  for (const model of entries) {
    const { id, sourceFile: file, ifcDataStore: store } = model;
    if (!file || !IFC.test(file.name) || !store || !ingestReady(model)) throw new Error('Save requires fully loaded local IFC or IFCZIP sources.');
    if (state.georefMutations.has(id) || hasScheduleChangesForModel(id, state)) {
      throw new Error('Export schedule or georeferencing changes to a new IFC before saving a project.');
    }
    const access = model.projectAccess === 'linked' && portable ? 'copy' : model.projectAccess ?? 'owned';
    const source = access === 'linked' ? await digest(file) : await repo.put(file);
    checkpoint();
    const view = state.mutationViews.get(id);
    const item: ProjectModel = { id, name: model.name, filename: file.name, source, access,
      placement: placementFor(state.modelPlacement, id), visible: model.visible, collapsed: model.collapsed, containment: [] };
    if (view && (view.getMutationCount() || view.getModifiedEntityCount() || view.getNewEntities().length)) {
      if (access !== 'owned') throw new Error('This reference has edits. Save it as an owned model.');
      const data = new Blob([snapshotOverlay(view, { sourceContentHash: source, schema: model.schemaVersion })]);
      if (data.size > maxOverlay) throw new Error('The overlay exceeds 64 MiB.');
      item.overlay = await repo.put(data);
      for (const row of view.getNewEntities()) {
        const level = store.spatialHierarchy?.elementToStorey.get(row.expressId);
        if (level !== undefined) item.containment.push([row.expressId, level]);
      }
    }
    models.push(item);
  }
  models.push(...existing?.missing ?? []);
  const drawings = await saveDrawings(blob => repo.put(blob));
  checkpoint();
  const session = state.session && state.workspaceMode === 'model'
    ? { modelId: state.session.modelId, storeyId: state.session.storeyId } : undefined;
  const revision = await repo.publish(checkRevision({ version: 1, date: new Date().toISOString(), parent,
    models, layout: state.modelLayout, session, drawings }), parent);
  if (!portable) active = { repo, revision, anchor, missing: existing?.missing ?? [] };
  checkpoint();
  const warnings = drawings && typeof drawings === 'object' && 'warnings' in drawings && Array.isArray(drawings.warnings) ? drawings.warnings : [];
  return warnings.join(' ');
}

async function restoreModel(entry: ProjectModel, file: File, load: Loader, primary: boolean, overlay?: string) {
  const { id: modelId, name, visible, collapsed, placement } = entry;
  await load(file, primary ? { kind: 'primary', modelId } : { kind: 'federated', modelId, name, visible, collapsed });
  const state = get(), model = state.models.get(modelId);
  if (model?.sourceFile !== file || !ingestReady(model) || !model.ifcDataStore) throw new Error('Could not open ' + name);
  state.updateModel(modelId, { name, visible, collapsed, projectAccess: entry.access === 'owned' ? undefined : entry.access });
  useViewerStore.setState(s => {
    const base = primary ? emptyPlacementState() : s.modelPlacement;
    return { modelPlacement: { ...base, placements: new Map(base.placements).set(modelId, placement), revision: s.modelPlacement.revision + 1 } };
  });
  if (!overlay) return;
  const target = modelEditTarget(get(), modelId);
  if (!target) throw new Error('Could not restore the IFC editor.');
  const { view, dataStore } = target;
  restoreOverlay(view, overlay, { sourceContentHash: entry.source });
  const deleted = view.getTombstones();
  for (const id of deleted) completeEntityRemoval(get, useViewerStore.setState, modelId, id, null);
  const changed = new Set<number>();
  for (const [id, storey] of entry.containment) {
    const row = view.getNewEntity(id);
    if (!row || deleted.has(id)) continue;
    dataStore.spatialHierarchy?.elementToStorey.set(id, storey);
    syncAuthoredTreeEntry(get(), modelId, id, row, true);
    changed.add(id);
  }
  for (const mutation of view.getMutations()) {
    if (deleted.has(mutation.entityId)) continue;
    const type = view.getNewEntity(mutation.entityId)?.type ?? dataStore.entities.getTypeName(mutation.entityId);
    if (/^Ifc(Wall|Beam|Column|Slab|Roof|Door|Window|Plate|Space|Stair|CurtainWall|Grid|OpeningElement|Member|BuildingElementProxy)/i.test(type ?? '')) {
      changed.add(mutation.entityId);
    }
  }
  useViewerStore.setState(s => ({ mutationVersion: s.mutationVersion + 1, dirtyModels: new Set(s.dirtyModels).add(modelId) }));
  if (changed.size) {
    const outcome = await requestRemesh(get, modelId, changed, 'hostsChanged');
    if (outcome.status !== 'applied') throw new Error('IFC edits loaded, but geometry rebuild failed. ' + outcome.status);
  }
}

export async function openProject(repo: Repository, load: Loader, previous = false) {
  const initial = available(), revision = await repo.head(previous);
  if (!revision) throw new Error('The selected project revision was not found.');
  const data = checkRevision(await repo.revision(revision));
  const sources = new Map<string, { file: File; overlay?: string }>();
  const missing: ProjectModel[] = [];
  for (const entry of data.models) {
    if (entry.access === 'linked') { missing.push(entry); continue; }
    const file = new File([await repo.get(entry.source)], entry.filename);
    let overlay: string | undefined;
    if (entry.overlay) {
      const blob = await repo.get(entry.overlay);
      if (blob.size > maxOverlay) throw new Error('The overlay exceeds 64 MiB.');
      overlay = await blob.text();
      restoreOverlay(new MutablePropertyView(null, entry.id), overlay, { sourceContentHash: entry.source });
    }
    sources.set(entry.id, { file, overlay });
  }
  await ensureMutationAuthoringRuntime();
  if (initial.models !== available().models || initial.mutationVersion !== get().mutationVersion) throw new Error('Session changed. Reopen the project.');
  const first = data.models[0];
  active = undefined;
  for (const entry of data.models) {
    const source = sources.get(entry.id);
    if (source) await restoreModel(entry, source.file, load, entry === first, source.overlay);
  }
  await restoreDrawings(data.drawings, hash => repo.get(hash));
  if (data.session) {
    const { modelId, storeyId } = data.session;
    get().enterModelWorkspace({ modelId, ...(storeyId !== null ? { storeyId } : {}) });
    if (data.layout !== 'auto') get().setModelLayout(data.layout);
  }
  active = { repo: previous ? undefined : repo, revision, anchor: sources.get(first.id)!.file, missing };
  return missing;
}

export async function relink(entry: ProjectModel, file: File, load: Loader, replace: boolean) {
  const project = currentProject();
  if (!project?.missing.includes(entry) || !IFC.test(file.name)) throw new Error('Choose a missing IFC link.');
  const hash = await digest(file);
  if (!replace && hash !== entry.source) throw new Error('File contents differ. Choose Update revision to accept the change.');
  if (currentProject() !== project || available().models.has(entry.id)) throw new Error('The project changed.');
  await restoreModel({ ...entry, source: hash }, file, load, false);
  project.missing = project.missing.filter(m => m !== entry);
}

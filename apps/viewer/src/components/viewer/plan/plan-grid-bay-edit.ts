/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { gridPlacementDependents } from '@ifc-lite/export';
import { effectiveMetadataRecord } from '@ifc-lite/parser';
import { useViewerStore } from '@/store';
import { toGlobalIdFromModels } from '@/store/globalId';
import { mutationDenial } from '@/store/mutation-permission';
import { readModelEditTarget, recordModellingEdit } from '@/store/slices/mutation-modelling-records';
import { runTransaction } from '@/lib/commands/modeling/transaction';
import type { ModelingCommand } from '@/lib/commands/modeling/types';
import { storeyGridAxes } from '@/lib/snap/sources/ifc-grid-store';
import { designGridDimensions, type GridBayDimension } from './plan-design-grid';

const ref = (value: unknown): number | null => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value
  : typeof value === 'string' && /^#[1-9]\d*$/.test(value) ? Number(value.slice(1)) : null;

/** Edit only an overlay-authored straight grid with exclusively owned geometry.
 * Source records cannot reference newly allocated IDs; changed source records
 * and all overlay entities are nevertheless checked for shared geometry. */
export function editGridBay(bay: GridBayDimension, metres: number): string | null {
  try {
    const state = useViewerStore.getState(), session = state.session;
    if (!session || session.storeyId === null || state.workspaceMode !== 'model') throw new Error('Choose a model floor first.');
    const denial = mutationDenial(state, session.modelId);
    if (denial) throw new Error(denial);
    if (state.modelPlacement.preview) throw new Error('Finish moving the model first.');
    if (!Number.isFinite(metres) || metres < 0.001 || metres > 10000) throw new Error('Spacing must be between 0.001 and 10000 metres.');
    const globalId = toGlobalIdFromModels(state.models, session.modelId, bay.gridId);
    if (state.selectedEntityId !== globalId && !state.selectedEntityIds.has(globalId)) throw new Error('Select this grid again.');
    const target = readModelEditTarget(state, session.modelId);
    if (!target || !target.view.getNewEntity(bay.gridId)) throw new Error('Spacing edits currently support grids created in this editing session. Imported grids can still be moved as a whole.');
    const axes = storeyGridAxes(target.dataStore, target.view, session.storeyId).filter(axis => axis.gridId === bay.gridId);
    const current = designGridDimensions(axes).find(item => item.key === bay.key);
    if (!current || Math.abs(current.metres - bay.metres) > 1e-8) throw new Error('The grid changed. Select the spacing again.');
    if (gridPlacementDependents(target.dataStore, target.view, new Set([bay.gridId])).size) {
      throw new Error('This grid supports dependent elements. Editing an individual axis is not supported because their placements and connections would also need updating.');
    }
    const reader = { entity: (id: number) => effectiveMetadataRecord(target.dataStore, id, target.view) };
    const read = (id: number, type: string) => {
      if (!target.view.getNewEntity(id)) throw new Error('Only exclusively owned, newly authored straight grid geometry can be edited.');
      const entity = reader.entity(id);
      if (entity?.type.toUpperCase() !== type) throw new Error('This grid has an unsupported axis or representation.');
      return entity.attributes;
    };
    const requiredRef = (value: unknown): number => { const id = ref(value); if (id === null) throw new Error('This grid has an unsupported reference.'); return id; };
    const list = (value: unknown): number[] => {
      if (!Array.isArray(value) || value.length > 2000) throw new Error('This grid has an unsupported axis list.');
      return value.map(requiredRef);
    };
    const grid = read(bay.gridId, 'IFCGRID');
    const allAxes = [...list(grid[7]), ...list(grid[8]), ...(grid[9] === null ? [] : list(grid[9]))];
    if (allAxes.length !== axes.length) throw new Error('Every grid axis must be straight and visible on this floor.');
    const shapeId = requiredRef(grid[6]), shape = read(shapeId, 'IFCPRODUCTDEFINITIONSHAPE');
    const reps = list(shape[2]);
    if (reps.length !== 1) throw new Error('This grid has additional representations and cannot be edited safely.');
    const rep = read(reps[0], 'IFCSHAPEREPRESENTATION'), sets = list(rep[3]);
    if (rep[1] !== 'FootPrint' || rep[2] !== 'GeometricCurveSet' || sets.length !== 1) throw new Error('Only a straight grid FootPrint is supported.');
    const curves = list(read(sets[0], 'IFCGEOMETRICCURVESET')[0]);
    const owners = new Map<number, Set<number>>([[shapeId, new Set([bay.gridId])], [reps[0], new Set([shapeId])], [sets[0], new Set([reps[0]])]]);
    const geometry = new Map<number, { points: number[]; a: number[]; b: number[] }>();
    for (const id of allAxes) {
      const axis = read(id, 'IFCGRIDAXIS'), curveId = requiredRef(axis[1]);
      if (!curves.includes(curveId) || owners.has(curveId)) throw new Error('Grid curves are shared or do not match their FootPrint.');
      owners.set(id, new Set([bay.gridId])); owners.set(curveId, new Set([id, sets[0]]));
      const points = list(read(curveId, 'IFCPOLYLINE')[0]);
      if (points.length !== 2 || points.some(point => owners.has(point))) throw new Error('Grid axes must have two exclusively owned endpoints.');
      const coordinates = points.map(point => {
        owners.set(point, new Set([curveId]));
        const values = read(point, 'IFCCARTESIANPOINT')[0];
        if (!Array.isArray(values) || values.length !== 2 || !values.every(value => typeof value === 'number' && Number.isFinite(value))) throw new Error('Grid coordinates must be finite 2D points.');
        return values as number[];
      });
      geometry.set(id, { points, a: coordinates[0], b: coordinates[1] });
    }
    if (curves.length !== allAxes.length) throw new Error('The grid FootPrint contains additional geometry.');
    const candidates = new Set([...target.view.getNewEntities().map(entity => entity.expressId), ...target.view.getMutations().map(mutation => mutation.entityId)]);
    if (candidates.size > 25000) throw new Error('Too many pending entities to verify grid ownership safely. Save and reopen the model before further editing.');
    let budget = 250000;
    for (const id of candidates) {
      const entity = reader.entity(id);
      // These schema attributes contain only numeric coordinates, never refs.
      if (entity && ['IFCCARTESIANPOINT', 'IFCDIRECTION'].includes(entity.type.toUpperCase())) continue;
      const pending: unknown[] = [...(entity?.attributes ?? [])];
      const visited = new Set<unknown>();
      while (pending.length) {
        if (--budget < 0) throw new Error('Grid ownership verification exceeded its safe work limit.');
        const value = pending.pop();
        if (Array.isArray(value)) {
          if (!visited.has(value)) {
            if (value.length > budget) throw new Error('Grid ownership verification exceeded its safe work limit.');
            visited.add(value); for (const item of value) pending.push(item);
          }
          continue;
        }
        const referenced = ref(value);
        if (referenced !== null && owners.has(referenced) && !owners.get(referenced)!.has(id)) throw new Error('Grid axes or geometry are shared with other entities. This spacing cannot be changed safely.');
      }
    }
    const from = geometry.get(bay.fromAxisId)!, to = geometry.get(bay.toAxisId)!;
    const dx = to.b[0] - to.a[0], dy = to.b[1] - to.a[1], length = Math.hypot(dx, dy);
    let nx = dy / length, ny = -dx / length;
    let distance = (to.a[0] - from.a[0]) * nx + (to.a[1] - from.a[1]) * ny;
    if (distance < 0) { nx = -nx; ny = -ny; distance = -distance; }
    if (!(distance > 0) || !Number.isFinite(distance)) throw new Error('The selected axes are degenerate.');
    const next = metres / current.metres * distance;
    for (const axis of axes.filter(axis => axis.family === bay.family && axis.axisId !== bay.toAxisId)) {
      const point = geometry.get(axis.axisId)!.a;
      const offset = (point[0] - from.a[0]) * nx + (point[1] - from.a[1]) * ny;
      if (offset > distance && next >= offset - 1e-8) throw new Error('The moved axis would reach or cross its next neighbour. Choose a smaller spacing.');
    }
    const command: ModelingCommand = {
      id: 'grid.edit-bay', labelKey: 'grid.label', hud: {}, snap: 'modeling',
      init: () => null, pointerMove: gesture => gesture, pointerDown: gesture => gesture,
      commit(_gesture, tx) {
        recordModellingEdit(tx.api, tx.modelId, (_methods, draft) => {
          [to.a, to.b].forEach((point, index) => draft.setPositionalAttribute(to.points[index], 0,
            [point[0] + nx * (next - distance), point[1] + ny * (next - distance)]));
        });
        return { created: [], deleted: [], remesh: [], select: [bay.gridId] };
      },
    };
    const outcome = runTransaction(useViewerStore, command, null, { get: useViewerStore.getState, modelId: session.modelId, storeyId: session.storeyId, workplane: null });
    return outcome.ok ? null : outcome.reason;
  } catch (error) { return error instanceof Error ? error.message : String(error); }
}

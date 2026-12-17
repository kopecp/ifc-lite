/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useViewerStore, type ViewerState } from '@/store';
import { joinWallsInStore, resolveWallJoinAnchor } from '@ifc-lite/create';
import { mutationDenial } from '@/store/mutation-permission';
import { isMutationAuthoringRuntimeLoaded } from '@/store/slices/mutationSlice.entry';
import { readModelEditTarget, recordModellingEdit } from '@/store/slices/mutation-modelling-records';
import { wallJoinRefusal } from '@/store/slices/mutation-wall-joins';
import { referenceRenderCorners } from '@/lib/appearance/reference-runtime/frame';
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import { buildStoreyWorkplane, isWorkplane } from '@/lib/commands/modeling/workplane';
import { recordWallTop, resolveWallTop } from '@/lib/commands/modeling/wall-top';
import { runTransaction } from '@/lib/commands/modeling/transaction';
import type { ModelingCommand, Vec3, Workplane } from '@/lib/commands/modeling/types';
import { storeyWallAxes } from '@/lib/snap/sources/semantic-walls';
import type { DetectedWall } from './detect-walls';
import type { WallLayer } from './review-geometry';
import { writeMaterialLayersInDraft } from '@/lib/authoring/material-layers';
import { PropertyValueType } from '@ifc-lite/data';
import { resolveSheetLevel, sheetLevels } from './sheet-levels';

export const MAX_DETECTED_WALLS = 200;
export interface WallTarget {
  readonly modelId: string;
  readonly storeyId: number;
  readonly reference: RegisteredAppearanceReference;
  readonly widthMetres: number;
  readonly heightMetres: number;
  readonly wallHeight: number;
  readonly attachTo: string | null;
}
export type WallCommitResult =
  | { ok: true; batchId: string; expressIds: readonly number[] }
  | { ok: false; reason: string };

interface Capture {
  model: ViewerState['models'] extends ReadonlyMap<string, infer M> ? M : never;
  placement: ViewerState['modelPlacement'];
  view: ReturnType<ViewerState['mutationViews']['get']>;
  revision: number;
  sessionEntry: number;
  plane: Workplane;
  corners: readonly Vec3[];
  consumed: boolean;
}
const captures = new WeakMap<WallTarget, Capture>();
const length = (a: Vec3, b: Vec3) => Math.hypot(...a.map((value, i) => value - b[i]));

/** Freeze the exact IFC target and calibrated quad the user is reviewing. */
export function resolveWallTarget(referenceId: string): WallTarget {
  const s = useViewerStore.getState(), session = s.session;
  if (!session || session.storeyId === null || s.workspaceMode !== 'model') throw new Error('Choose a model and floor in the Model workspace first.');
  const denial = mutationDenial(s, session.modelId);
  if (denial) throw new Error(denial);
  if (!isMutationAuthoringRuntimeLoaded()) throw new Error('Wait for the modeling tools to finish loading.');
  if (s.modelPlacement.preview) throw new Error('Finish repositioning the model before reviewing walls.');
  const reference = s.appearanceReferences.get(referenceId);
  if (!reference) throw new Error('Choose a registered drawing reference.');
  if (reference.storey && resolveSheetLevel(reference, sheetLevels(s, session.modelId))?.storeyId !== session.storeyId) {
    throw new Error('Choose the model and floor assigned to this drawing, or reassign it before reviewing walls.');
  }
  const rendered = referenceRenderCorners(reference, s);
  if (!rendered) throw new Error('The drawing reference belongs to a different coordinate frame.');
  const plane = buildStoreyWorkplane(s, session.modelId, session.storeyId, 0);
  if (!isWorkplane(plane)) throw new Error(plane.refused);
  const corners = rendered.map(point => plane.renderToLocal(point));
  if (corners.some(point => !point.every(Number.isFinite) || Math.abs(point[2]) > 0.001)) {
    throw new Error('The drawing must lie on the selected floor.');
  }
  const [a, b, c, d] = corners;
  const widthMetres = length(a, b), heightMetres = length(a, d);
  const tolerance = Math.max(widthMetres, heightMetres, 1) * 1e-8;
  const determinant = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
  if (!(widthMetres > 0 && heightMetres > 0) || Math.abs(determinant) < 1e-8
    || c.some((value, axis) => Math.abs(value - b[axis] - d[axis] + a[axis]) > tolerance)) {
    throw new Error('The drawing must have a non-degenerate affine calibration.');
  }
  // Raster detectors use one physical scale for width. A skewed raster would
  // need direction-dependent thickness, so do not silently guess it.
  const dot = (b[0] - a[0]) * (d[0] - a[0]) + (b[1] - a[1]) * (d[1] - a[1]);
  if (Math.abs(dot) > widthMetres * heightMetres * 1e-6) throw new Error('Wall recognition requires a rectangular drawing calibration.');
  const model = s.models.get(session.modelId)!;
  const view = s.mutationViews.get(session.modelId);
  const top = resolveWallTop(s, session.modelId, session.storeyId, 0);
  const target: WallTarget = Object.freeze({ modelId: session.modelId, storeyId: session.storeyId, reference,
    widthMetres, heightMetres, wallHeight: top.Height, attachTo: top.attachTo });
  captures.set(target, { model, placement: s.modelPlacement, view, revision: view?.getMutationRevision() ?? 0,
    sessionEntry: session.entry, plane, corners, consumed: false });
  return target;
}

function currentCapture(target: WallTarget): Capture {
  const capture = captures.get(target), s = useViewerStore.getState();
  if (!capture || capture.consumed) throw new Error('These wall proposals were already accepted or are no longer available. Review the drawing again.');
  const denial = mutationDenial(s, target.modelId);
  if (denial) throw new Error(denial);
  if (s.workspaceMode !== 'model' || s.session?.entry !== capture.sessionEntry
    || s.session.modelId !== target.modelId || s.session.storeyId !== target.storeyId
    || s.models.get(target.modelId) !== capture.model || s.modelPlacement !== capture.placement
    || s.appearanceReferences.get(target.reference.id) !== target.reference
    || s.mutationViews.get(target.modelId) !== capture.view
    || (capture.view?.getMutationRevision() ?? 0) !== capture.revision) {
    throw new Error('The drawing, model or selected floor changed. Review the wall proposals again.');
  }
  if (!referenceRenderCorners(target.reference, s)) throw new Error('The drawing coordinate frame changed. Review it again.');
  return capture;
}

type Point = readonly [number, number];
const segmentKey = (a: Point, b: Point) => [a.map(value => value.toFixed(4)).join(','), b.map(value => value.toFixed(4)).join(',')].sort().join(':');

/** Only join exact shared ends or T landings among the proposals. The normal
 * manual tool also searches nearby existing walls, which the reviewer did not
 * select here. Keep the candidate set bounded to one partner per end. */
function junctions(walls: readonly DetectedWall[]): [number, number][] {
  const pairs: [number, number][] = [];
  const epsilon = 1e-10;
  const delta = ({ a, b }: DetectedWall) => [b[0] - a[0], b[1] - a[1]];
  const seen = new Set<string>();
  for (const [i, wall] of walls.entries()) {
    const [dx, dy] = delta(wall);
    for (const p of [wall.a, wall.b]) {
      const j = walls.findIndex(other => {
        const [u, v] = delta(other), x = p[0] - other.a[0], y = p[1] - other.a[1];
        const projection = x * u + y * v;
        return Math.abs(dx * v - dy * u) > epsilon && Math.abs(x * v - y * u) <= epsilon
          && projection >= -epsilon && projection <= u * u + v * v + epsilon;
      });
      if (j < 0) continue;
      const pair: [number, number] = i < j ? [i, j] : [j, i];
      if (!seen.has(pair.join(':'))) pairs.push(pair);
      seen.add(pair.join(':'));
    }
  }
  return pairs;
}

/** a/b are NORMALIZED raster coordinates (top-left origin), thickness is metres.
 * One real modeling transaction provides rollback, collaboration and grouped Undo. */
export function commitWalls(target: WallTarget, walls: readonly (DetectedWall & { layers?: readonly WallLayer[] })[], fixedHeight?: number): WallCommitResult {
  try {
    const capture = currentCapture(target);
    const height = fixedHeight ?? target.wallHeight;
    if (!walls.length || walls.length > MAX_DETECTED_WALLS) throw new Error(`Choose between 1 and ${MAX_DETECTED_WALLS} walls.`);
    if (!Number.isFinite(height) || height < 0.01 || height > 1000) throw new Error('Wall height must be between 0.01 and 1000 metres.');
    const [origin, right, , bottom] = capture.corners;
    const map = (point: Point): Point => {
      if (point.length !== 2 || point.some(value => !Number.isFinite(value) || value < 0 || value > 1)) throw new Error('Wall endpoints must be normalized drawing coordinates between 0 and 1.');
      return [origin[0] + (right[0] - origin[0]) * point[0] + (bottom[0] - origin[0]) * point[1],
        origin[1] + (right[1] - origin[1]) * point[0] + (bottom[1] - origin[1]) * point[1]];
    };
    const existing = readModelEditTarget(useViewerStore.getState(), target.modelId);
    if (!existing) throw new Error('The IFC model is no longer available.');
    const keys = new Set(storeyWallAxes(existing.dataStore, existing.view, target.storeyId).map(wall => segmentKey(wall.a, wall.b)));
    const mapped = walls.map(wall => {
      const a = map(wall.a), b = map(wall.b);
      if (!Number.isFinite(wall.thickness) || wall.thickness < 0.01 || wall.thickness > 20
        || Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.01) throw new Error('Each wall needs a valid length and thickness between 0.01 and 20 metres.');
      const key = segmentKey(a, b);
      if (keys.has(key)) throw new Error('A proposed wall duplicates another proposal or an existing wall. Remove the duplicate first.');
      keys.add(key);
      const layers = wall.layers;
      if (layers && (!layers.length || layers.length > 64 || layers.some(l => !l.name.trim() || l.name.length > 255
        || !Number.isFinite(l.thickness) || l.thickness <= 0
        || (l.conductivity !== undefined && (!Number.isFinite(l.conductivity) || l.conductivity <= 0)))
        || Math.abs(layers.reduce((sum, l) => sum + l.thickness, 0) - wall.thickness) > 1e-6)) {
        throw new Error('Check layer names, positive values and the total wall thickness.');
      }
      return { a, b, thickness: wall.thickness, layers };
    });
    const command: ModelingCommand = {
      id: 'sustainability.accept-walls', labelKey: 'modelingCommand.wall.label', hud: {}, snap: 'modeling',
      init: () => null, pointerMove: gesture => gesture, pointerDown: gesture => gesture,
      commit(_gesture, tx) {
        const created: number[] = [];
        for (const wall of mapped) {
          const result = tx.store.addWall(target.modelId, target.storeyId, {
            Start: [wall.a[0], wall.a[1], 0], End: [wall.b[0], wall.b[1], 0], Thickness: wall.thickness, Height: height,
          });
          if ('error' in result) throw new Error(result.error);
          created.push(result.expressId);
          if (fixedHeight === undefined && target.attachTo) recordWallTop(tx.store, target.modelId, result.expressId, target.attachTo);
        }
        const pairs = wallJoinRefusal(tx.store, target.modelId) ? [] : junctions(walls);
        if (pairs.length || mapped.some(wall => wall.layers)) {
          recordModellingEdit(tx.api, target.modelId, (methods, draft) => {
            mapped.forEach(({ layers }, index) => {
              if (!layers) return;
              writeMaterialLayersInDraft(existing, draft, methods, {
                kind: 'wall', target: 'element', elementId: created[index], typeId: null,
                layers: layers.map(l => ({ material: { name: l.name }, thickness: l.thickness })),
              });
            });
            if (!pairs.length) return;
            const anchor = resolveWallJoinAnchor(existing.dataStore, draft.getMutationView());
            for (const [i, j] of pairs) joinWallsInStore(draft, existing.dataStore, anchor, created[i], created[j]);
          });
        }
        // The fingerprint prevents reusing a conductivity after an inspector
        // edit replaces the corresponding material or changes the stack.
        mapped.forEach(({ layers }, index) => layers?.forEach((layer, pos) => {
          if (layer.conductivity === undefined) return;
          const set = (key: string, value: string | number) => tx.store.setProperty(target.modelId, created[index],
            'IfcLite_WallLayers', 'Layer' + (pos + 1) + key, value, typeof value === 'string' ? PropertyValueType.Label : PropertyValueType.Real);
          if (!set('Name', layer.name) || !set('Thickness', layer.thickness) || !set('Conductivity', layer.conductivity)) {
            throw new Error('Failed to store layer conductivity.');
          }
        }));
        return { created, deleted: [], remesh: created, select: created };
      },
    };
    const outcome = runTransaction(useViewerStore, command, null, { get: useViewerStore.getState,
      modelId: target.modelId, storeyId: target.storeyId, workplane: capture.plane });
    if (!outcome.ok) return outcome;
    if (!outcome.batchId) throw new Error('No wall changes were recorded.');
    capture.consumed = true;
    return { ok: true, batchId: outcome.batchId, expressIds: outcome.result.created };
  } catch (error) { return { ok: false, reason: error instanceof Error ? error.message : String(error) }; }
}

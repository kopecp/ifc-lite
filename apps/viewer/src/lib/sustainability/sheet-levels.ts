/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { ViewerState } from '@/store';
import type { AppearanceDraftSettings } from '@/lib/appearance/draft-types';
import { DEFAULT_APPEARANCE_SETTINGS } from '@/lib/appearance/settings';
import { ownReferenceStorey, type ReferenceStorey, type RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import { buildStoreyWorkplane, isWorkplane } from '@/lib/commands/modeling/workplane';
import { modelStoreys } from '@/lib/commands/modeling/workspace-storeys';
import { totalYupOffset, viewerToIfcAxes } from '@/lib/geo/coordinate-frame';
import { placementFrameCoordinateInfo } from '@/lib/model-placement/persistence';
import { formatElevation } from '@/lib/storeys/storey-length';

export interface SheetLevel extends ReferenceStorey {
  readonly name: string;
  readonly label: string;
  /** Local level displayed by the storey picker. Use settings.offsetW for world Z. */
  readonly elevation: number;
  readonly settings: AppearanceDraftSettings;
}

/** Unproject the actual authoring floor once, including federation alignment,
 * model placement and RTC. Roof/tool offsets never affect a placed sheet. */
export function sheetLevels(state: ViewerState, modelId = state.session?.modelId ?? state.activeModelId): SheetLevel[] {
  if (!modelId || state.modelPlacement.preview) return [];
  const model = state.models.get(modelId);
  if (!model?.ifcDataStore || model.projectAccess) return [];
  const view = state.mutationViews.get(modelId);
  const offset = totalYupOffset(placementFrameCoordinateInfo(state));
  const levels: SheetLevel[] = [];
  for (const { expressId: storeyId, name, elevation } of modelStoreys(state, modelId)) {
    const workplane = buildStoreyWorkplane(state, modelId, storeyId, 0);
    if (!isWorkplane(workplane)) continue;
    const { origin, u, v } = workplane.plane;
    if (Math.abs(u[1]) > 1e-8 || Math.abs(v[1]) > 1e-8) continue;
    const anchor = viewerToIfcAxes({ x: origin[0] + offset.x, y: origin[1] + offset.y, z: origin[2] + offset.z });
    const direction = viewerToIfcAxes({ x: u[0], y: u[1], z: u[2] });
    const rotationDegrees = Math.atan2(direction.y, direction.x) * 180 / Math.PI;
    if (![anchor.x, anchor.y, anchor.z, rotationDegrees, elevation].every(Number.isFinite)) continue;
    const positional = view?.getPositionalMutationsForEntity(storeyId);
    const guid = positional?.has(0) ? positional.get(0)
      : view?.getAttributeMutationsForEntity(storeyId).find(attribute => attribute.name === 'GlobalId')?.value
        ?? view?.getNewEntity(storeyId)?.attributes[0] ?? model.ifcDataStore.entities.getGlobalId(storeyId);
    const globalId = typeof guid === 'string' && guid.length > 0 && guid.length <= 255 ? guid : undefined;
    const label = (name || '#' + storeyId) + ' · ' + formatElevation(elevation) + ' m';
    levels.push({ modelId, storeyId, globalId, name, label, elevation, settings: {
      ...DEFAULT_APPEARANCE_SETTINGS, kind: 'planar', plane: 'xy', repeatS: false, repeatT: false,
      offsetU: anchor.x, offsetV: anchor.y, offsetW: anchor.z, rotationDegrees,
    } });
  }
  return levels;
}

/** New registrations start at the floor origin. Reassigning an existing
 * drawing keeps its measured XY anchor and orientation in the world frame. */
export function sheetLevelSettings(level: SheetLevel, previous?: AppearanceDraftSettings): AppearanceDraftSettings {
  if (!previous) return { ...level.settings };
  return { ...previous, kind: 'planar', plane: 'xy', repeatS: false, repeatT: false, offsetW: level.settings.offsetW };
}

/** The metadata disambiguates coplanar levels. Never attach a stale registration
 * to an unrelated IFC just because it happens to sit at the same elevation. */
export function resolveSheetLevel(reference: Pick<RegisteredAppearanceReference, 'cornersIfcWorld' | 'storey'>,
  levels: readonly SheetLevel[]): SheetLevel | undefined {
  const assigned = reference.storey;
  const matches = levels.filter(level => {
    if (assigned && (level.modelId !== assigned.modelId || (assigned.globalId
      ? assigned.globalId !== level.globalId : assigned.storeyId !== level.storeyId))) return false;
    return reference.cornersIfcWorld.every(corner => Math.abs(corner[2] - level.settings.offsetW) <= 0.0001);
  });
  return matches.length === 1 ? matches[0] : undefined;
}

/** Project revisions normally preserve model IDs. If a sheet is restored
 * against a reopened IFC with a different session ID, only a unique storey
 * GlobalId on the same plane can bind it again. Copies in a federation can
 * share GlobalIds, so never guess between them. Keep missing links intact. */
export function restoredSheetStoreys(state: ViewerState, references: readonly RegisteredAppearanceReference[]) {
  const cached = new Map<string, SheetLevel[]>();
  const levels = (modelId: string) => {
    let rows = cached.get(modelId);
    if (!rows) {
      rows = sheetLevels(state, modelId);
      cached.set(modelId, rows);
    }
    return rows;
  };
  let all: SheetLevel[] | undefined;
  return references.map(reference => {
    const stored = reference.storey;
    if (!stored?.globalId) return reference;
    const rows = state.models.has(stored.modelId) ? levels(stored.modelId)
      : (all ??= [...state.models.keys()].flatMap(levels));
    const matches = rows.filter(level => level.globalId === stored.globalId);
    if (matches.length !== 1) return reference;
    const [match] = matches;
    if (stored.modelId === match.modelId && stored.storeyId === match.storeyId) return reference;
    const candidate = { ...reference, storey: ownReferenceStorey(match) };
    return resolveSheetLevel(candidate, matches) ? candidate : reference;
  });
}

/** One document can supply many sheets. Its live source reflects the last
 * page opened, so always render the page number of the frozen registration. */
export function sheetName(reference: RegisteredAppearanceReference, name: string) {
  const page = reference.pdf?.recipe.page.pageNumber;
  return page ? name.replace(/ · page \d+$/, ' · page ' + page) : name;
}

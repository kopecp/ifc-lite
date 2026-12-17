/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { GeometryProcessor, MeshData } from '@ifc-lite/geometry';
import type { ViewerState } from '@/store';
import { totalYupOffset } from '@/lib/geo/coordinate-frame';
import { applyAffine, sameCrsAlignment } from '@/lib/commands/modeling/workplane-alignment';
import { displayedTranslation, placementFor } from '@/lib/model-placement/state';
import { modelPointToWorkspacePoint } from '@/lib/model-placement/rotation';
import { fromRenderTranslation } from '@/lib/model-placement/translation';
import type { Point3 } from './analytical-model';

/** Viewer render frame, in metres with IFC axes. The viewer already handles the
 * federation rebase. Keep engineering coordinates in doubles until subtracting
 * the scene centre for GPU buffers. */
export function zUp(point: Point3): Point3 {
  return fromRenderTranslation({ x: point[0], y: point[1], z: point[2] });
}

function shown(s: ViewerState, modelId: string) {
  const placement = { translation: displayedTranslation(s.modelPlacement, modelId),
    rotation: placementFor(s.modelPlacement, modelId).rotation };
  return (point: Point3) => modelPointToWorkspacePoint(zUp(point), placement);
}

/** Raw CPU geometry is already aligned, but its local origin and the display
 * placement still need applying. Used for both preview and shadow surfaces. */
export function meshPointReader(s: ViewerState, modelId: string) {
  const place = shown(s, modelId);
  return (mesh: MeshData, vertex: number): Point3 => {
    const i = vertex * 3, p = mesh.positions;
    return place([p[i] + (mesh.origin?.[0] ?? 0), p[i + 1] + (mesh.origin?.[1] ?? 0), p[i + 2] + (mesh.origin?.[2] ?? 0)]);
  };
}

/** Reverse the Honeybee exporter rebase (rust/export/src/rooms.rs, floor_profiles).
 * All profiles contribute to its minimum, even those later skipped as degenerate.
 * Profile transform getters are f32, so context at large grid coordinates would
 * drift. In that case disable overlays and leave analytical export unaffected. */
export function spaceProfileOrigin(processor: GeometryProcessor, content: Uint8Array): Point3 | null {
  const profiles = processor.extractProfiles(content);
  if (!profiles) return null;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  try {
    if (profiles.length > 200_000) return null;
    for (let i = 0; i < profiles.length; i++) {
      const entry = profiles.get(i);
      if (!entry) continue;
      try {
        if (entry.ifcType !== 'IfcSpace') continue;
        const t = entry.transform, ring = entry.outerPoints;
        if (Math.max(Math.abs(t[12]), Math.abs(t[13]), Math.abs(t[14])) >= 65_536) return null;
        for (let j = 0; j + 1 < ring.length; j += 2) {
          const x = ring[j], y = ring[j + 1];
          minX = Math.min(minX, t[0] * x + t[4] * y + t[12]);
          minY = Math.min(minY, -(t[2] * x + t[6] * y + t[14]));
          minZ = Math.min(minZ, t[1] * x + t[5] * y + t[13]);
        }
      } finally { entry.free(); }
    }
  } finally { profiles.free(); }
  return [minX, minY, minZ].every(Number.isFinite) ? [minX, minY, minZ] : null;
}

export type ToScene = (point: Point3) => Point3;

/** Maps only the preview. Neither export file is round-tripped through the GPU. */
export function spaceToScene(s: ViewerState, modelId: string, origin: Point3 | null): ToScene | null {
  const model = s.models.get(modelId);
  if (!origin || !model || model.federationAlignmentStatus === 'reprojected') return null;
  const aligned = model.federationAlignmentStatus === 'same-crs' ? sameCrsAlignment(s, modelId) : null;
  if (!aligned && model.federationAlignmentStatus === 'same-crs') return null;
  const offset = totalYupOffset(aligned?.sourceFrame ?? model.geometryResult?.coordinateInfo);
  const place = shown(s, modelId);
  return ([x, y, z]) => {
    const render: Point3 = [x + origin[0] - offset.x, z + origin[2] - offset.y, -(y + origin[1]) - offset.z];
    return place(aligned ? applyAffine(aligned.transform, render) : render);
  };
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import * as THREE from 'three';
import type { AnalyticalSurface, Point3 } from '@/lib/sustainability/analytical-model';
import type { ToScene } from '@/lib/sustainability/analytical-frame';

/** Analytical display colours only. Never applied to an IFC mesh itself. */
export const colors = {
  wall: '#23a7a5', roof: '#82c6c5', shared: '#d89148', floor: '#8295ac',
  shade: '#9a82be', opening: '#3e80c7', selected: '#ffcb47', edge: '#244253',
} as const;

export interface SurfaceView {
  zone: string;
  selected: string;
  energy: boolean;
  roofs: boolean;
}

export function shownSurface(surface: AnalyticalSurface, view: SurfaceView) {
  return view.energy && (!view.zone || surface.adjacent.includes(view.zone))
    && (view.roofs || surface.kind !== 'Roof');
}

function colorOf(face: AnalyticalSurface) {
  if (face.kind === 'Shade') return colors.shade;
  if (face.kind === 'Roof') return colors.roof;
  if (face.adjacent.length === 2) return colors.shared;
  return face.kind.includes('Wall') ? colors.wall : colors.floor;
}

/** Twice the oriented area. Subtract the first vertex before accumulating
 * cross products to keep small windows precise at large site coordinates. */
function areaVector(points: readonly Point3[]) {
  const normal = new THREE.Vector3();
  if (points.length < 3) return normal;
  const origin = new THREE.Vector3(...points[0]), a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let i = 1; i < points.length - 1; i++) {
    a.set(...points[i]).sub(origin);
    b.set(...points[i + 1]).sub(origin);
    normal.add(a.cross(b));
  }
  return normal;
}

export function grossArea(points: readonly Point3[]) {
  return areaVector(points).length() / 2;
}

export function sceneBounds(surfaces: readonly AnalyticalSurface[], place: ToScene) {
  const box = new THREE.Box3();
  for (const surface of surfaces) {
    if (surface.kind === 'Shade') continue;
    for (const p of surface.points) box.expandByPoint(new THREE.Vector3(...place(p)));
  }
  return { centre: box.getCenter(new THREE.Vector3()), span: Math.max(1, box.getSize(new THREE.Vector3()).length()) };
}

interface Patch {
  face: AnalyticalSurface;
  points: readonly Point3[];
  triangles: readonly number[][];
  lines: readonly number[];
  color: THREE.Color;
}

/** Project to the dominant plane. Earcut preserves concave faces and holes.
 * Closed loops are opened before indexing because triangulateShape removes
 * their last entry. Openings receive their own fill and select the parent. */
function patch(face: AnalyticalSurface, rings: readonly (readonly Point3[])[], color: string): Patch {
  const n = areaVector(rings[0]).toArray().map(Math.abs);
  const omit = n.indexOf(Math.max(...n));
  const points: Point3[] = [], lines: number[] = [];
  const paths = rings.map(raw => {
    const ring = raw.length && raw[0].every((v, i) => v === raw[raw.length - 1][i]) ? raw.slice(0, -1) : raw;
    const start = points.length;
    return ring.map((point, index) => {
      points.push(point);
      lines.push(start + index, start + (index + 1) % ring.length);
      return new THREE.Vector2(point[(omit + 1) % 3], point[(omit + 2) % 3]);
    });
  });
  const triangles = THREE.ShapeUtils.triangulateShape(paths[0], paths.slice(1));
  return { face, points, triangles, lines, color: new THREE.Color(color) };
}

export function layoutSurfaces(surfaces: readonly AnalyticalSurface[], local: ToScene) {
  const patches: Patch[] = [];
  for (const face of surfaces) {
    const windows = (face.openings ?? []).map(w => w.points.map(local));
    patches.push(patch(face, [face.points.map(local), ...windows], colorOf(face)));
    for (const opening of windows) patches.push(patch(face, [opening], colors.opening));
  }
  return patches;
}

/** Two draw calls for every visible zone. Picking indexes triangles into the
 * same exact list of surfaces that drives the export and the inspector. */
export function surfaceBuffers(patches: ReturnType<typeof layoutSurfaces>, view: SurfaceView) {
  const faceIds: string[] = [];
  const positions: number[] = [], edges: number[] = [], rgb: number[] = [];
  const highlight = new THREE.Color(colors.selected);
  for (const item of patches) {
    if (!shownSurface(item.face, view)) continue;
    const color = view.selected === item.face.id ? highlight : item.color;
    for (const triangle of item.triangles) {
      faceIds.push(item.face.id);
      for (const index of triangle) {
        positions.push(...item.points[index]);
        rgb.push(color.r, color.g, color.b);
      }
    }
    for (const i of item.lines) edges.push(...item.points[i]);
  }
  return { faceIds, positions, edges, rgb };
}

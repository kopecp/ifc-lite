/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { MathUtils, Matrix4, Vector3, type PerspectiveCamera } from 'three';
import type { CfdEdge, CfdMesh } from '@/lib/cfd/types';

/** Count incidence by original vertex id. Three's EdgesGeometry also includes
 * creases and welds nearby coordinates, which could conceal an actual gap. */
export function inspectEdges({ positions, indices }: CfdMesh) {
  const stride = positions.length / 3;
  const keys = new Float64Array(indices.length);
  for (let i = 0; i < indices.length; i++) {
    const a = indices[i], b = indices[i % 3 === 2 ? i - 2 : i + 1];
    keys[i] = Math.min(a, b) * stride + Math.max(a, b);
  }
  keys.sort();
  let free = 0, defects = 0;
  for (let i = 0; i < keys.length; i++) {
    if (keys[i] === keys[i - 1]) continue;
    if (keys[i] !== keys[i + 1]) free++;
    else if (keys[i] === keys[i + 2]) defects++;
  }
  const boundary = new Uint32Array(2 * free), nonManifold = new Uint32Array(2 * defects);
  let b = 0, d = 0;
  for (let i = 0; i < keys.length; i++) {
    if (keys[i] === keys[i - 1]) continue;
    if (keys[i] !== keys[i + 1]) {
      boundary[b++] = Math.floor(keys[i] / stride);
      boundary[b++] = keys[i] % stride;
    } else if (keys[i] === keys[i + 2]) {
      nonManifold[d++] = Math.floor(keys[i] / stride);
      nonManifold[d++] = keys[i] % stride;
    }
  }
  return { nonManifold, ...groupBoundaries(positions, indices, boundary) };
}

/** Rank candidates for inspection only. A free edge can also be the
 * outside of an already filled sheet. The worker checks the actual patch. */
function candidateAreas(positions: number[], indices: number[], edges: Uint32Array) {
  const stride = positions.length / 3;
  const lookup = new Set<number>();
  const outgoing = new Int32Array(edges.length ? stride : 0).fill(-1);
  const degree = new Uint32Array(outgoing.length);
  for (let i = 0; i < edges.length; i += 2) {
    degree[edges[i]]++;
    degree[edges[i + 1]]++;
    lookup.add(edges[i] * stride + edges[i + 1]);
  }
  const next = (i: number) => i % 3 === 2 ? i - 2 : i + 1;
  for (let i = 0; edges.length && i < indices.length; i++) {
    const a = indices[i], b = indices[next(i)];
    if (degree[a] !== 2 || degree[b] !== 2) continue;
    if (lookup.has(Math.min(a, b) * stride + Math.max(a, b))) outgoing[a] = outgoing[a] === -1 ? i : -2;
  }
  const origin = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3();
  return (start: number, count: number) => {
    if (count < 3 || count > 256) return 0;
    origin.fromArray(positions, start * 3);
    n.set(0, 0, 0);
    const ring: number[] = [];
    let id = start;
    for (let i = 0; i < count; i++) {
      const edge = outgoing[id];
      if (edge < 0 || (i > 0 && id === start)) return 0;
      ring.push(edge);
      a.fromArray(positions, id * 3).sub(origin);
      id = indices[next(edge)];
      b.fromArray(positions, id * 3).sub(origin);
      n.add(a.cross(b));
    }
    const area = n.length() / 2;
    if (id !== start || !area) return 0;
    n.normalize();
    for (const i of ring) {
      a.fromArray(positions, indices[i] * 3);
      b.fromArray(positions, indices[next(i)] * 3).sub(a);
      c.fromArray(positions, indices[next(next(i))] * 3).sub(a);
      // Outward perimeter of a filled panel, or too far from a common plane.
      if (b.cross(c).normalize().dot(n) > .9999 || Math.abs(a.sub(origin).dot(n)) > .002) return 0;
    }
    return area;
  };
}

function groupBoundaries(positions: number[], indices: number[], edges: Uint32Array) {
  const parent = new Int32Array(edges.length ? positions.length / 3 : 0).fill(-1);
  function root(id: number) {
    while (parent[id] >= 0) {
      const next = parent[id];
      if (parent[next] >= 0) parent[id] = parent[next];
      id = next;
    }
    return id;
  }
  for (let i = 0; i < edges.length; i += 2) {
    let a = root(edges[i]), b = root(edges[i + 1]);
    if (a === b) continue;
    if (parent[a] > parent[b]) [a, b] = [b, a];
    parent[a] += parent[b];
    parent[b] = a;
  }
  const byRoot = new Map<number, { area: number; length: number; count: number; start: number; end: number }>();
  const a = new Vector3(), b = new Vector3();
  for (let i = 0; i < edges.length; i += 2) {
    const key = root(edges[i]);
    let group = byRoot.get(key);
    if (!group) {
      group = { area: 0, length: 0, count: 0, start: 0, end: 0 };
      byRoot.set(key, group);
    }
    a.fromArray(positions, edges[i] * 3);
    b.fromArray(positions, edges[i + 1] * 3);
    group.length += a.distanceTo(b);
    group.count += 2;
  }
  const area = candidateAreas(positions, indices, edges);
  for (const [id, group] of byRoot) group.area = area(id, group.count / 2);
  const groups = [...byRoot.values()].sort((left, right) => right.area - left.area || right.length - left.length);
  let offset = 0;
  for (const group of groups) {
    group.start = group.end = offset;
    offset += group.count;
  }
  const boundary = new Uint32Array(edges.length);
  for (let i = 0; i < edges.length; i += 2) {
    const group = byRoot.get(root(edges[i]))!;
    boundary[group.end++] = edges[i];
    boundary[group.end++] = edges[i + 1];
  }
  return {
    boundary, count: groups.length,
    rim(index: number) {
      const group = groups[index];
      if (!group?.area) return;
      const pairs: CfdEdge[] = [];
      for (let i = group.start; i < group.end; i += 2) pairs.push([boundary[i], boundary[i + 1]]);
      return pairs;
    },
    group(index: number) {
      const group = groups[index];
      return group && boundary.subarray(group.start, group.end);
    },
  };
}

/** Fit actual vertices in perspective. A bounding sphere would unnecessarily
 * shrink long tilted panels. Preserve the existing view whenever it fits. */
export function fitFrame(camera: PerspectiveCamera, positions: number[], target: Vector3,
  direction: Vector3, minimum: number, ids?: Uint32Array) {
  const basis = new Matrix4().lookAt(direction, new Vector3(), camera.up).transpose();
  const tangent = Math.tan(MathUtils.degToRad(camera.fov / 2));
  const v = new Vector3();
  let tight = 0, padded = 0;
  const count = ids?.length ?? positions.length / 3;
  for (let i = 0; i < count; i++) {
    v.fromArray(positions, 3 * (ids ? ids[i] : i)).sub(target).applyMatrix4(basis);
    const extent = Math.max(Math.abs(v.x) / camera.aspect, Math.abs(v.y)) / tangent;
    tight = Math.max(tight, v.z + extent);
    padded = Math.max(padded, v.z + extent / (ids ? .68 : .92));
  }
  const distance = tight <= minimum ? minimum : padded;
  return target.clone().addScaledVector(direction.clone().normalize(), distance);
}

/** Look approximately perpendicular to the rim from outside the shell. A
 * single straight crack has no unique plane, so retain the user's side. */
export function boundaryFrame(camera: PerspectiveCamera, positions: number[], ids: Uint32Array, centre: Vector3) {
  const target = new Vector3(), p = new Vector3();
  for (const id of ids) target.add(p.fromArray(positions, 3 * id));
  target.divideScalar(ids.length);
  const axis = new Vector3(), normal = new Vector3();
  for (const id of ids) {
    p.fromArray(positions, 3 * id).sub(target);
    if (p.lengthSq() > axis.lengthSq()) axis.copy(p);
  }
  for (const id of ids) {
    p.fromArray(positions, 3 * id).sub(target).cross(axis);
    if (p.lengthSq() > normal.lengthSq()) normal.copy(p);
  }
  const view = camera.position.clone().sub(target);
  if (normal.lengthSq() <= 1e-16 * axis.lengthSq() ** 2) {
    normal.copy(view).projectOnPlane(axis);
    if (normal.lengthSq() <= 1e-16 * view.lengthSq()) {
      if (Math.abs(axis.x) > .9 * axis.length()) normal.set(0, 1, 0);
      else normal.set(1, 0, 0);
      normal.projectOnPlane(axis);
    }
  }
  normal.normalize();
  const outward = normal.dot(target.clone().sub(centre));
  if ((outward || normal.dot(view)) < 0) normal.negate();
  // Keep horizontal roofs nearly north-up, just off the orbit control pole.
  if (Math.abs(normal.z) > .999) normal.y -= .08;
  return { target, position: fitFrame(camera, positions, target, normal, 1e-6, ids) };
}

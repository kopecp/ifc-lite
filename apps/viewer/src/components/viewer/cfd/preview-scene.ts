/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { CfdEdge as Edge, CfdMesh, CfdResult } from '@/lib/cfd/types';
import { boundaryFrame, fitFrame, inspectEdges } from './preview-boundaries';

export { boundaryFrame, fitFrame, inspectEdges };

interface RepairState { enabled: boolean; edges: Edge[]; patch: number[]; onEdge(edge: Edge): void }

interface Bucket { box: THREE.Box3; faces: number[] }
interface Candidate { edge: Edge; distance: number; point: THREE.Vector3; normal: THREE.Vector3; count: number }
const creaseDegrees = 12;
const creaseCosine = Math.cos(THREE.MathUtils.degToRad(creaseDegrees));

/** The result is already rebased, Z up. Bin by triangle centre once, but
 * cull against each bucket's full bounds so long edges stay pickable. */
export function createEdgePicker({ positions, indices }: CfdMesh) {
  const bins = new Map<number, Bucket>();
  const bounds = new THREE.Box3().setFromArray(positions);
  const scale = 31 / Math.max(1e-12, bounds.getSize(new THREE.Vector3()).length());
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const load = (i: number) => {
    a.fromArray(positions, indices[i] * 3);
    b.fromArray(positions, indices[i + 1] * 3);
    c.fromArray(positions, indices[i + 2] * 3);
  };
  const centre = new THREE.Vector3();
  for (let i = 0; i < indices.length; i += 3) {
    load(i);
    centre.copy(a).add(b).add(c).multiplyScalar(1 / 3).sub(bounds.min).multiplyScalar(scale).floor();
    const key = centre.x + 32 * centre.y + 1024 * centre.z;
    let bin = bins.get(key);
    if (!bin) {
      bin = { box: new THREE.Box3(), faces: [] };
      bins.set(key, bin);
    }
    bin.box.expandByPoint(a).expandByPoint(b).expandByPoint(c);
    bin.faces.push(i);
  }
  const p = new THREE.Vector3(), q = new THREE.Vector3(), ray = new THREE.Ray();
  const u = new THREE.Vector3(), v = new THREE.Vector3(), normal = new THREE.Vector3();
  return (camera: THREE.PerspectiveCamera, x: number, y: number, width: number, height: number, radius = 8): Edge | null => {
    if (width <= 0 || height <= 0 || x < 0 || y < 0 || x > width || y > height) return null;
    camera.updateMatrixWorld();
    // Narrow the frustum to a square in CSS pixels, independent of DPR, zoom
    // and camera distance. The pointer can lie just outside a hole rim.
    const crop = new THREE.Matrix4().set(
      width / (2 * radius), 0, 0, (width / 2 - x) / radius,
      0, height / (2 * radius), 0, (y - height / 2) / radius,
      0, 0, 1, 0, 0, 0, 0, 1,
    ).multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse);
    const frustum = new THREE.Frustum().setFromProjectionMatrix(crop);
    const nearby: Bucket[] = [], candidates = new Map<number, Candidate>();
    const consider = (i: number, j: number, start: THREE.Vector3, end: THREE.Vector3) => {
      // Clip in camera space before projecting edges that cross the eye plane.
      if (Math.max(start.z, end.z) < -camera.far || Math.min(start.z, end.z) > -camera.near) return;
      p.copy(start); q.copy(end);
      if (start.z > -camera.near) p.lerp(end, (-camera.near - start.z) / (end.z - start.z));
      if (end.z > -camera.near) q.lerp(start, (-camera.near - end.z) / (start.z - end.z));
      u.copy(p).applyMatrix4(camera.projectionMatrix); v.copy(q).applyMatrix4(camera.projectionMatrix);
      const dx = (v.x - u.x) * width / 2, dy = (u.y - v.y) * height / 2;
      const length2 = dx * dx + dy * dy;
      if (length2 < 1e-8) return;
      const px = x - (u.x + 1) * width / 2, py = y - (1 - u.y) * height / 2;
      const t = THREE.MathUtils.clamp((px * dx + py * dy) / length2, 0, 1);
      const distance = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (distance > radius * radius) return;
      // Both incident triangles are in the same cropped frustum at the
      // snapped point. Prefer visible creases and free edges over undrawn
      // triangulation seams, while keeping isolated seams pickable.
      const key = Math.min(i, j) * (positions.length / 3) + Math.max(i, j);
      const other = candidates.get(key);
      if (other) {
        other.count++;
        if (other.count === 2 && normal.dot(other.normal) > creaseCosine) other.distance += 4;
        if (other.count > 2) other.distance = Math.sqrt(distance);
        return;
      }
      // Perspective-correct interpolation in eye space avoids losing depth
      // precision when unprojecting nearly coplanar surfaces at long range.
      const point = p.clone().lerp(q, t * p.z / ((1 - t) * q.z + t * p.z));
      if (point.z >= -camera.far) candidates.set(key, {
        edge: i < j ? [i, j] : [j, i], distance: Math.sqrt(distance), point, normal: normal.clone(), count: 1,
      });
    };
    for (const bin of bins.values()) {
      if (!frustum.intersectsBox(bin.box)) continue;
      nearby.push(bin);
      for (const i of bin.faces) {
        load(i);
        a.applyMatrix4(camera.matrixWorldInverse); b.applyMatrix4(camera.matrixWorldInverse); c.applyMatrix4(camera.matrixWorldInverse);
        THREE.Triangle.getNormal(a, b, c, normal);
        consider(indices[i], indices[i + 1], a, b);
        consider(indices[i + 1], indices[i + 2], b, c);
        consider(indices[i + 2], indices[i], c, a);
      }
    }
    // Check visibility at the snapped point, not at the pointer. A closer
    // edge in screen space can be entirely behind an opaque panel.
    const ranked = [...candidates.values()].sort((left, right) => left.distance - right.distance || right.point.z - left.point.z);
    ray.origin.setFromMatrixPosition(camera.matrixWorld);
    candidate: for (const { point, edge } of ranked) {
      ray.direction.copy(point).transformDirection(camera.matrixWorld);
      for (const bin of nearby) {
        if (!ray.intersectsBox(bin.box)) continue;
        for (const i of bin.faces) {
          load(i);
          if (!ray.intersectTriangle(a, b, c, false, p)) continue;
          const hitZ = p.applyMatrix4(camera.matrixWorldInverse).z;
          if (hitZ <= -camera.near && hitZ > point.z * (1 - 1e-10)) continue candidate;
        }
      }
      return edge;
    }
    return null;
  };
}

/** Display-only geometry. Call from useThreeScene to preserve WebGL refusal handling. */
export function createShellScene(container: HTMLElement, result: CfdResult, source: CfdMesh) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#f1f5f9');
  const geometry = (mesh: CfdMesh) => {
    const buffer = new THREE.BufferGeometry();
    buffer.setAttribute('position', new THREE.Float32BufferAttribute(mesh.positions, 3));
    buffer.setIndex(mesh.indices);
    // Facet normals keep roof ridges and façade corners sharp.
    return buffer;
  };
  const shellGeometry = geometry(result);
  const edges = new THREE.EdgesGeometry(shellGeometry, creaseDegrees);
  const line = new THREE.LineBasicMaterial({ color: '#31556a', transparent: true, opacity: .68, depthWrite: false });
  const ridges = new THREE.LineSegments(edges, line);
  scene.add(ridges);
  const shellMaterial = new THREE.MeshStandardMaterial({ color: '#8bc6dc', flatShading: true, roughness: .95, side: THREE.DoubleSide });
  const sourceMaterial = new THREE.MeshBasicMaterial({ color: '#475569', wireframe: true,
    transparent: true, opacity: .18, depthWrite: false, side: THREE.DoubleSide });
  const comparison = new THREE.MeshStandardMaterial({ color: '#b8c2c9', roughness: 1, flatShading: true, side: THREE.DoubleSide });
  const shell = new THREE.Mesh(shellGeometry, shellMaterial);
  // A large federation can have millions of triangles. Defer allocation
  // until the user actually chooses to compare against the original.
  let original: THREE.Mesh<THREE.BufferGeometry, THREE.Material> | undefined;
  scene.add(shell, new THREE.HemisphereLight('#ffffff', '#64748b', 2));
  const sun = new THREE.DirectionalLight('#ffffff', 2);
  sun.position.set(1, -2, 4);
  scene.add(sun);
  shellGeometry.computeBoundingBox();
  const box = shellGeometry.boundingBox ?? new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(1, 1, 1));
  const centre = box.getCenter(new THREE.Vector3()), diagonal = Math.max(1, box.getSize(new THREE.Vector3()).length());
  const camera = new THREE.PerspectiveCamera(42, 1, diagonal / 1000, diagonal * 20);
  const direction = new THREE.Vector3(1, -1.3, .9).normalize();
  camera.up.set(0, 0, 1);
  camera.position.copy(centre).addScaledVector(direction, diagonal * 1.28);
  const canvas = renderer.domElement;
  const controls = new OrbitControls(camera, canvas);
  controls.zoomToCursor = true;
  controls.target.copy(centre);
  controls.update();
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  container.append(canvas);
  const render = () => renderer.render(scene, camera);

  // Use screen-space widths. WebGL's native lineWidth is limited to 1px on
  // most drivers. Depth testing keeps highlights behind the shell hidden.
  const markers = new THREE.Group();
  scene.add(markers);
  const strokes = (color: string, width: number, order: number) => {
    const material = new LineMaterial({ color: new THREE.Color(color), transparent: true, depthWrite: false });
    material.linewidth = width;
    const lines = new LineSegments2(new LineSegmentsGeometry(), material);
    lines.renderOrder = order;
    lines.visible = false;
    markers.add(lines);
    return lines;
  };
  const rim = strokes('#f08a00', 3, 2), defect = strokes('#c80016', 4, 3), focus = strokes('#ff6600', 6, 4);
  const selected = strokes('#d8107b', 6, 5), hover = strokes('#00e4ed', 4, 6);
  const fill = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
    color: '#13cc69', transparent: true, opacity: .68, depthWrite: false, side: THREE.DoubleSide,
    forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  }));
  fill.visible = false;
  fill.renderOrder = 1;
  markers.add(fill);
  const vertices = (ids: ArrayLike<number>) => {
    const data = new Float32Array(ids.length * 3);
    for (let i = 0; i < ids.length; i++) {
      const offset = ids[i] * 3;
      for (let j = 0; j < 3; j++) data[3 * i + j] = result.positions[offset + j];
    }
    return data;
  };
  const setLines = (lines: LineSegments2, ids: ArrayLike<number>) => {
    lines.geometry.dispose();
    lines.geometry = new LineSegmentsGeometry();
    lines.visible = ids.length > 0;
    if (lines.visible) lines.geometry.setPositions(vertices(ids));
  };
  let repair: RepairState | undefined, picker: ReturnType<typeof createEdgePicker> | undefined;
  let analysis: ReturnType<typeof inspectEdges> | undefined;
  const inspect = () => analysis ??= inspectEdges(result);
  let hovered: Edge | null = null, frame = 0, press: PointerEvent | undefined;
  const highlight = (edge: Edge | null) => {
    canvas.style.cursor = !markers.visible ? '' : edge ? 'pointer' : 'crosshair';
    if (hovered?.[0] === edge?.[0] && hovered?.[1] === edge?.[1]) return;
    hovered = edge;
    setLines(hover, edge ?? []);
    render();
  };
  const clearHover = () => {
    cancelAnimationFrame(frame);
    highlight(null);
  };
  const syncMarkers = () => {
    press = undefined;
    markers.visible = shellMaterial.polygonOffset = !!repair?.enabled && shell.visible;
    shellMaterial.polygonOffsetFactor = shellMaterial.polygonOffsetUnits = 1;
    clearHover();
    render();
  };
  const setRepair = (next: RepairState) => {
    if (!!repair?.enabled !== next.enabled) {
      picker = next.enabled ? createEdgePicker(result) : undefined;
      setLines(rim, next.enabled && result.diagnostics.boundaryEdges > 0 ? inspect().boundary : []);
      setLines(defect, next.enabled && result.diagnostics.nonManifoldEdges > 0 ? inspect().nonManifold : []);
      if (!next.enabled) setLines(focus, []);
    }
    repair = next;
    setLines(selected, next.enabled ? next.edges.flat() : []);
    fill.geometry.dispose();
    fill.geometry = new THREE.BufferGeometry();
    fill.visible = next.enabled && next.patch.length > 0;
    if (fill.visible) fill.geometry.setAttribute('position', new THREE.BufferAttribute(vertices(next.patch), 3));
    syncMarkers();
  };
  const pick = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    return picker?.(camera, event.clientX - rect.left, event.clientY - rect.top, rect.width, rect.height) ?? null;
  };
  const withinClick = (event: PointerEvent) => press && press.pointerId === event.pointerId
    && Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) <= 4;
  const listeners = new AbortController();
  const { signal } = listeners;
  // OrbitControls owns capture, panning and rotation. Any movement beyond
  // the click threshold (even if it returns to the start) cancels the pick.
  canvas.addEventListener('pointerdown', event => {
    if (!markers.visible) return;
    clearHover();
    press = event.isPrimary && event.button === 0 && !event.ctrlKey && !event.shiftKey && !event.metaKey && !event.altKey
      ? event : undefined;
  }, { signal });
  canvas.addEventListener('pointermove', event => {
    if (!markers.visible) return;
    if (!withinClick(event)) press = undefined;
    if (event.buttons || !event.isPrimary || event.pointerType === 'touch') return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => highlight(pick(event)));
  }, { signal });
  canvas.addEventListener('pointerup', event => {
    const clicked = markers.visible && event.button === 0 && withinClick(event);
    press = undefined;
    if (!clicked) return;
    const edge = pick(event);
    if (edge) repair?.onEdge(edge);
  }, { signal });
  for (const name of ['pointerleave', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(name, () => { press = undefined; clearHover(); }, { signal });
  }
  const update = () => { clearHover(); render(); };
  let atHome = true;
  const leaveHome = () => { atHome = false; };
  const frameView = (position: THREE.Vector3, target: THREE.Vector3) => {
    const distance = position.distanceTo(target);
    camera.position.copy(position);
    controls.target.copy(target);
    camera.near = Math.min(diagonal / 1000, distance / 250);
    camera.far = Math.max(diagonal * 20, distance + diagonal);
    camera.updateProjectionMatrix();
    controls.update();
    update();
  };
  const reset = () => {
    atHome = true;
    setLines(focus, []);
    frameView(fitFrame(camera, result.positions, centre, direction, diagonal * 1.28), centre);
  };
  const resize = () => {
    const width = Math.max(1, container.clientWidth), height = Math.max(1, container.clientHeight);
    renderer.setSize(width, height);
    camera.aspect = width / height;
    if (atHome) { reset(); return; }
    camera.updateProjectionMatrix();
    update();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  controls.addEventListener('start', leaveHome);
  controls.addEventListener('change', update);
  markers.visible = false;
  resize();
  return {
    reset,
    setRepair,
    boundaryCount() { return result.diagnostics.boundaryEdges ? inspect().count : 0; },
    focusBoundary(index: number) {
      if (!result.diagnostics.boundaryEdges) return;
      const ids = inspect().group(index);
      if (!ids) return;
      leaveHome();
      setLines(focus, ids);
      const { position, target } = boundaryFrame(camera, result.positions, ids, centre);
      frameView(position, target);
      return inspect().rim(index);
    },
    replaceResult(next: CfdResult) {
      if (next === result) return;
      result = next;
      analysis = undefined;
      setLines(focus, []);
      shell.geometry.dispose();
      ridges.geometry.dispose();
      shell.geometry = geometry(result);
      ridges.geometry = new THREE.EdgesGeometry(shell.geometry, creaseDegrees);
      const previous = repair;
      repair = undefined;
      if (previous?.enabled) setRepair({ ...previous, edges: [], patch: [] });
      else render();
    },
    compare(sourceOnly: boolean, overlay: boolean) {
      if ((sourceOnly || overlay) && !original) {
        original = new THREE.Mesh(geometry(source), comparison);
        scene.add(original);
      }
      shell.visible = ridges.visible = !sourceOnly;
      if (original) {
        original.visible = sourceOnly || overlay;
        original.material = sourceOnly ? comparison : sourceMaterial;
      }
      syncMarkers();
    },
    dispose() {
      listeners.abort(); cancelAnimationFrame(frame);
      controls.removeEventListener('start', leaveHome);
      controls.removeEventListener('change', update);
      for (const object of [rim, defect, focus, selected, hover, fill]) {
        object.geometry.dispose();
        object.material.dispose();
      }
      ridges.geometry.dispose(); line.dispose(); comparison.dispose();
      observer.disconnect(); controls.dispose(); shell.geometry.dispose(); original?.geometry.dispose();
      shellMaterial.dispose(); sourceMaterial.dispose(); renderer.dispose(); canvas.remove();
    },
  };
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { runOrDeferWebglRelease } from '@/lib/deferred-webgl-release';
import type { AnalyticalSurface } from '@/lib/sustainability/analytical-model';
import type { ToScene } from '@/lib/sustainability/analytical-frame';
import { colors, layoutSurfaces, sceneBounds, surfaceBuffers, type SurfaceView } from './surface-layout';
import { contextLayers, type ContextView } from './context-layers';

export type PreviewView = SurfaceView & ContextView & { opacity: number };
interface SceneEvents {
  onPick(id: string): void;
  onWarning(message: string): void;
}
export interface PreviewScene {
  update(view: PreviewView): void;
  fit(preset?: 'top' | 'iso'): void;
  dispose(): void;
}

/** Render only after interaction or a layer change. No second IFC loader, no
 * writes to viewport visibility, model placements or the user's camera. */
export function createPreviewScene(container: HTMLElement, surfaces: readonly AnalyticalSurface[],
  place: ToScene, events: SceneEvents): PreviewScene {
  const { centre, span } = sceneBounds(surfaces, place);
  const local: ToScene = ([x, y, z]) => [x - centre.x, y - centre.y, z - centre.z];
  const patches = layoutSurfaces(surfaces, p => local(place(p)));
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  const scene = new THREE.Scene(), canvas = renderer.domElement;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -span * 10, span * 30);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, canvas);
  controls.zoomToCursor = true;
  controls.minZoom = .04;
  controls.maxZoom = 200;
  controls.rotateSpeed = .7;
  const fills = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.DoubleSide, forceSinglePass: true, transparent: true, opacity: .76,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  }));
  const edges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({
    color: colors.edge, transparent: true, opacity: .91, depthWrite: false,
  }));
  fills.renderOrder = 1;
  edges.renderOrder = 2;
  scene.add(fills, edges);
  let frame = 0;
  const render = () => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; renderer.render(scene, camera); });
  };
  canvas.style.cursor = 'grab';
  container.appendChild(canvas);
  controls.addEventListener('change', render);
  const overlays = contextLayers(scene, local, render, events.onWarning);
  let previous: SurfaceView | undefined, faceIds: string[] = [];
  function update(view: PreviewView) {
    if (!previous || previous.selected !== view.selected || previous.zone !== view.zone
      || previous.energy !== view.energy || previous.roofs !== view.roofs) {
      const buffers = surfaceBuffers(patches, view);
      faceIds = buffers.faceIds;
      fills.geometry.dispose();
      edges.geometry.dispose();
      fills.geometry = new THREE.BufferGeometry();
      fills.geometry.setAttribute('position', new THREE.Float32BufferAttribute(buffers.positions, 3));
      fills.geometry.setAttribute('color', new THREE.Float32BufferAttribute(buffers.rgb, 3));
      edges.geometry = new THREE.BufferGeometry();
      edges.geometry.setAttribute('position', new THREE.Float32BufferAttribute(buffers.edges, 3));
      previous = view;
    }
    fills.material.opacity = view.opacity;
    overlays.sync(view);
    render();
  }

  const ray = new THREE.Raycaster(), start = new THREE.Vector2();
  const down = (event: PointerEvent) => { start.set(event.clientX, event.clientY); };
  const pick = (event: PointerEvent) => {
    if (event.button !== 0 || !faceIds.length || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return;
    const rect = canvas.getBoundingClientRect();
    const point = new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
    ray.setFromCamera(point, camera);
    const index = ray.intersectObject(fills, false)[0]?.faceIndex;
    events.onPick(index === undefined || index === null ? '' : faceIds[index]);
  };
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointerup', pick);

  function resize() {
    const w = Math.max(1, container.clientWidth), h = Math.max(1, container.clientHeight);
    const perPixel = span * .55 / Math.min(w, h);
    camera.right = w * perPixel;
    camera.top = h * perPixel;
    camera.left = -camera.right;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    render();
  }
  function fit(preset?: 'top' | 'iso') {
    const direction = preset === 'top' ? new THREE.Vector3(0, -.00001, 1)
      : preset === 'iso' ? new THREE.Vector3(1, -1.6, 1.15) : camera.position.clone().sub(controls.target);
    const bounds = new THREE.Box3().setFromObject(scene);
    const size = bounds.isEmpty() ? span : Math.max(1, bounds.getSize(new THREE.Vector3()).length());
    bounds.getCenter(controls.target);
    camera.position.copy(direction.normalize().multiplyScalar(size * 2)).add(controls.target);
    camera.zoom = span / size;
    controls.minZoom = Math.min(.04, camera.zoom);
    camera.near = -Math.max(size, span) * 10;
    camera.far = Math.max(size, span) * 30;
    camera.updateProjectionMatrix();
    controls.update();
    render();
  }
  fit('iso');
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  return { update, fit, dispose() {
    if (frame) cancelAnimationFrame(frame);
    observer.disconnect();
    controls.removeEventListener('change', render);
    controls.dispose();
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointerup', pick);
    overlays.dispose();
    fills.geometry.dispose(); fills.material.dispose();
    edges.geometry.dispose(); edges.material.dispose();
    renderer.dispose();
    canvas.remove();
    runOrDeferWebglRelease(() => {
      try { renderer.forceContextLoss(); }
      catch (error) { console.warn('[analytical] WebGL cleanup failed', error); }
    });
  } };
}

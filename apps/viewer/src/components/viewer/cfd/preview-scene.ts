/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CfdMesh } from '@/lib/cfd/types';

/** Display-only geometry. Call from useThreeScene to preserve WebGL refusal handling. */
export function createShellScene(container: HTMLElement, result: CfdMesh, source: CfdMesh) {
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
  const edges = new THREE.EdgesGeometry(shellGeometry, 12);
  const line = new THREE.LineBasicMaterial({ color: '#31556a', transparent: true, opacity: .68 });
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
  camera.up.set(0, 0, 1);
  camera.position.copy(centre).add(new THREE.Vector3(1, -1.3, .9).normalize().multiplyScalar(diagonal * 1.28));
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(centre);
  controls.update();
  controls.saveState();
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  container.append(renderer.domElement);
  const render = () => renderer.render(scene, camera);
  const resize = () => {
    const width = Math.max(1, container.clientWidth), height = Math.max(1, container.clientHeight);
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    render();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  controls.addEventListener('change', render);
  resize();
  return {
    reset() { controls.reset(); render(); },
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
      render();
    },
    dispose() {
      edges.dispose(); line.dispose(); comparison.dispose();
      observer.disconnect(); controls.dispose(); shellGeometry.dispose(); original?.geometry.dispose();
      shellMaterial.dispose(); sourceMaterial.dispose(); renderer.dispose(); renderer.domElement.remove();
    },
  };
}

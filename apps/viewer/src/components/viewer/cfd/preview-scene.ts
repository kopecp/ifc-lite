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
    buffer.computeVertexNormals();
    return buffer;
  };
  const shellGeometry = geometry(result), sourceGeometry = geometry(source);
  const shellMaterial = new THREE.MeshStandardMaterial({ color: '#38bdf8', roughness: .8, side: THREE.DoubleSide });
  const sourceMaterial = new THREE.MeshBasicMaterial({ color: '#475569', wireframe: true,
    transparent: true, opacity: .18, depthWrite: false, side: THREE.DoubleSide });
  const shell = new THREE.Mesh(shellGeometry, shellMaterial), original = new THREE.Mesh(sourceGeometry, sourceMaterial);
  original.visible = false;
  scene.add(shell, original, new THREE.HemisphereLight('#ffffff', '#64748b', 2));
  const sun = new THREE.DirectionalLight('#ffffff', 2);
  sun.position.set(1, -2, 4);
  scene.add(sun);
  shellGeometry.computeBoundingBox();
  const box = shellGeometry.boundingBox ?? new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(1, 1, 1));
  const centre = box.getCenter(new THREE.Vector3()), diagonal = Math.max(1, box.getSize(new THREE.Vector3()).length());
  const camera = new THREE.PerspectiveCamera(42, 1, diagonal / 1000, diagonal * 20);
  camera.up.set(0, 0, 1);
  camera.position.copy(centre).add(new THREE.Vector3(1, -1.3, .9).normalize().multiplyScalar(diagonal * 1.5));
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(centre);
  controls.update();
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
  return { showSource(show: boolean) { original.visible = show; render(); }, dispose() {
    observer.disconnect(); controls.dispose(); shellGeometry.dispose(); sourceGeometry.dispose();
    shellMaterial.dispose(); sourceMaterial.dispose(); renderer.dispose(); renderer.domElement.remove();
  } };
}

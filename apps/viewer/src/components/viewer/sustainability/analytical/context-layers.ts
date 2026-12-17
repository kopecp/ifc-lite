/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import * as THREE from 'three';
import { useViewerStore } from '@/store';
import { referenceRenderCorners } from '@/lib/appearance/reference-runtime/frame';
import { appearanceAssets } from '@/lib/appearance/model-assets';
import { meshPointReader, zUp, type ToScene } from '@/lib/sustainability/analytical-frame';
import { resolve as t } from '@/i18n/registry';

export interface ContextView {
  models: readonly string[];
  drawings: readonly string[];
}

interface Layer { dispose(): void }

function layer(scene: THREE.Scene, geometry: THREE.BufferGeometry, material: THREE.MeshBasicMaterial, order: number): Layer {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = order;
  scene.add(mesh);
  return { dispose() {
    scene.remove(mesh);
    geometry.dispose();
    material.map?.dispose();
    material.dispose();
  } };
}

/** Never clone the full federation. Merge explicitly enabled CPU meshes into
 * one display-only buffer per model and report missing or bounded context. */
function modelLayer(scene: THREE.Scene, id: string, local: ToScene, warn: (message: string) => void): Layer {
  const s = useViewerStore.getState(), geometry = s.models.get(id)?.geometryResult;
  const point = meshPointReader(s, id);
  const positions: number[] = [], indices: number[] = [];
  let omitted = !!geometry?.instancedGeometryAabbs?.size;
  for (const mesh of geometry?.meshes ?? []) {
    const ref = s.resolveGlobalIdFromModels(mesh.expressId);
    if (!ref || ref.modelId !== id) { omitted = true; continue; }
    if (s.mutationViews.get(id)?.isDeleted(ref.expressId) || mesh.ifcType === 'IfcSpace') continue;
    if (positions.length + mesh.positions.length > 1_500_000 || indices.length + mesh.indices.length > 1_500_000) {
      omitted = true;
      break;
    }
    const offset = positions.length / 3;
    for (let i = 0; i < mesh.positions.length / 3; i++) positions.push(...local(point(mesh, i)));
    for (const index of mesh.indices) indices.push(index + offset);
  }
  if (omitted || !indices.length) warn(t('analytical.contextOmitted'));
  const buffer = new THREE.BufferGeometry();
  buffer.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  buffer.setIndex(indices);
  // Hide triangulation diagonals on ordinary models. For a dense mesh the
  // edge adjacency hash is expensive, so draw its indexed wireframe directly.
  if (indices.length < 150_000) {
    const edges = new THREE.EdgesGeometry(buffer, 15);
    buffer.dispose();
    const ink = new THREE.LineBasicMaterial({ color: '#475569', transparent: true, opacity: .65, depthWrite: false });
    const outline = new THREE.LineSegments(edges, ink);
    outline.renderOrder = 3;
    scene.add(outline);
    return { dispose() { scene.remove(outline); edges.dispose(); ink.dispose(); } };
  }
  const material = new THREE.MeshBasicMaterial({ color: '#475569', wireframe: true, transparent: true,
    opacity: .31, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
  return layer(scene, buffer, material, 3);
}

/** Drawings reuse exactly the placed, calibrated page (including its crop).
 * Copy out of the owner's retained bitmap before returning it to the cache. */
async function drawingLayer(scene: THREE.Scene, id: string, local: ToScene, signal: AbortSignal) {
  const s = useViewerStore.getState(), reference = s.appearanceReferences.get(id);
  const corners = reference && referenceRenderCorners(reference, s);
  if (!reference || !corners) throw new Error(t('analytical.drawingOmitted'));
  const owner = { kind: 'draft' as const, id: 'energy:' + crypto.randomUUID() };
  appearanceAssets.retain(reference.assetId, owner);
  try {
    const bitmap = await appearanceAssets.decode(reference.assetId, owner, signal);
    signal.throwIfAborted();
    const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('analytical.drawingOmitted'));
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const quad = new THREE.BufferGeometry();
    quad.setAttribute('position', new THREE.Float32BufferAttribute(corners.flatMap(p => [...local(zUp(p))]), 3));
    quad.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    const material = new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide, transparent: true,
      opacity: .86, depthWrite: false, forceSinglePass: true });
    return layer(scene, quad, material, -1);
  } finally { appearanceAssets.releaseOwner(owner); }
}

/** Per-layer lifetimes. Switching a zone never re-decodes a PDF. */
export function contextLayers(scene: THREE.Scene, local: ToScene, render: () => void, warn: (message: string) => void) {
  const models = new Map<string, Layer>(), drawings = new Map<string, Layer>();
  function syncLayers(layers: Map<string, Layer>, ids: readonly string[], create: (id: string) => Layer) {
    for (const [id, resource] of layers) if (!ids.includes(id)) {
      resource.dispose();
      layers.delete(id);
    }
    for (const id of ids) if (!layers.has(id)) layers.set(id, create(id));
  }
  return {
    sync(view: ContextView) {
      syncLayers(models, view.models, id => modelLayer(scene, id, local, warn));
      syncLayers(drawings, view.drawings, id => {
        let resource: Layer | undefined;
        const controller = new AbortController();
        const { signal } = controller;
        void drawingLayer(scene, id, local, signal).then(ready => {
          if (signal.aborted) { ready.dispose(); return; }
          resource = ready;
          render();
        }).catch((failure: unknown) => {
          if (!signal.aborted) {
            console.warn('[analytical] Drawing overlay unavailable', failure);
            warn(t('analytical.drawingOmitted'));
          }
        });
        return { dispose() { controller.abort(); resource?.dispose(); } };
      });
    },
    dispose() {
      for (const active of [models, drawings]) {
        for (const resource of active.values()) resource.dispose();
        active.clear();
      }
    },
  };
}

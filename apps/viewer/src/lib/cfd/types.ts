/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
export interface CfdMesh { positions: number[]; indices: number[] }
export interface CfdSource extends CfdMesh {
  version: 1;
  origin: [number, number, number];
  cellSize: number;
  closingRadius: number;
  sources: { id: string; name: string; triangles: number; mutationRevision: number;
    placement: { translation: readonly number[]; rotation: { angle: number; pivot: readonly number[] } } }[];
}
export interface CfdDiagnostics {
  units: 'm'; axes: 'IFC Z-up'; cellSize: number; closingRadius: number;
  inputTriangles: number; outputTriangles: number; outputVertices: number;
  boundaryEdges: number; nonManifoldEdges: number; orientationErrors: number;
  watertight: boolean; components: number; volume: number; area: number;
  gridCells: number; gridShape: number[]; filledInteriorCells: number;
  selfIntersections: 'not_checked'; warnings: string[];
}
export interface CfdResult extends CfdMesh {
  version: 1; origin: [number, number, number]; diagnostics: CfdDiagnostics;
}
export interface CfdOptions { modelIds: string[]; visibleOnly: boolean; cellSize: number; closingRadius: number }

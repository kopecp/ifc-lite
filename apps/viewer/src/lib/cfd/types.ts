/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
export interface CfdMesh { positions: number[]; indices: number[] }
export interface CfdSource extends CfdMesh {
  version: 1;
  origin: [number, number, number];
  detailTolerance: number;
  gapTolerance: number;
  minimumPlaneArea?: number;
  preserveCourtyards: boolean;
  parts: { firstTriangle: number; triangleCount: number; ifcType: string }[];
  sources: { id: string; name: string; triangles: number; mutationRevision: number;
    placement: { translation: readonly number[]; rotation: { angle: number; pivot: readonly number[] } } }[];
}
export interface CfdDiagnostics {
  units: 'm'; axes: 'IFC Z-up'; algorithm: 'planar-envelope'; detailTolerance: number; gapTolerance: number;
  inputTriangles: number; outputTriangles: number; outputVertices: number;
  boundaryEdges: number; nonManifoldEdges: number; orientationErrors: number;
  nonManifoldVertices: number; degenerateTriangles: number;
  minimumPlaneArea: number; automaticPlaneArea: boolean;
  watertight: boolean; components: number; volume: number; area: number;
  sectionCount: number; sourcePlanes: number; provenInteriorTriangles: number; excludedTriangles: number; excludedClasses: Record<string, number>; reconstructedFaces: number;
  selfIntersections: 'not_checked'; warnings: string[];
}
export interface CfdResult extends CfdMesh {
  version: 1; origin: [number, number, number]; diagnostics: CfdDiagnostics;
}
export interface CfdOptions {
  modelIds: string[]; visibleOnly: boolean; detailTolerance: number;
  gapTolerance: number; preserveCourtyards: boolean;
  /** Omit for automatic complexity control. Zero disables the extra area filter. */
  minimumPlaneArea?: number;
}

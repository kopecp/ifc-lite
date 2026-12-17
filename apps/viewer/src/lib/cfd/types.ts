/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
export interface CfdMesh { positions: number[]; indices: number[] }
interface CfdRepairs { gapTolerance: number; sealOpenings: boolean; filterDetails?: boolean }
export interface CfdSource extends CfdMesh, CfdRepairs {
  version: 1;
  visibilityExcludedTriangles?: number;
  origin: [number, number, number];
  parts: {
    firstTriangle: number; triangleCount: number; ifcType: string;
    /** Request-local key shared by every mesh of the same model and occurrence. */
    elementId?: number;
    /** Selected host reached through IfcRelFillsElement and IfcRelVoidsElement. */
    hostElementId?: number;
  }[];
  sources: { id: string; name: string; triangles: number; mutationRevision: number;
    placement: { translation: readonly number[]; rotation: { angle: number; pivot: readonly number[] } } }[];
}
export interface CfdDiagnostics extends CfdRepairs {
  units: 'm'; axes: 'IFC Z-up'; algorithm: 'exterior-3d';
  extraction: 'source-faces' | 'exposed-components' | 'exposed-panels' | 'split-faces';
  occludedTriangles?: number; cleanedAtRepair?: number; stlPrecisionError?: boolean;
  inputTriangles: number; outputTriangles: number; outputVertices: number;
  boundaryEdges: number; nonManifoldEdges: number; orientationErrors: number;
  nonManifoldVertices: number; degenerateTriangles: number;
  sealedOpenings: number; patchedHoles: number;
  manualRepairs?: number;
  watertight: boolean; components: number; volume: number; area: number;
  excludedTriangles: number; excludedClasses: Record<string, number>;
  selfIntersections: number; warnings: string[];
}
export interface CfdResult extends CfdMesh {
  version: 1; origin: [number, number, number]; diagnostics: CfdDiagnostics;
}
export interface CfdOptions extends CfdRepairs { modelIds: string[]; visibleOnly: boolean }
export type CfdEdge = [number, number];
export type CfdMeshEdit = CfdResult & ({ operation: 'clean' }
  | { operation: 'propose' | 'repair'; edges: CfdEdge[]; selectedOnly: boolean });
export interface CfdProposal {
  indices: number[];
  removedTriangles: number[];
  kind: 'boundary' | 'through' | 'bridge' | 'sheet';
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { WallLayer } from './review-geometry';
import { requestAnalysis } from './local-analysis';

export type Point3 = readonly [number, number, number];
type Point2 = readonly [number, number];
export interface AnalyticalWall {
  id: string;
  a: Point2;
  b: Point2;
  thickness?: number;
  height?: number;
  layers?: readonly WallLayer[];
  openings?: readonly { kind: 'Window' | 'Door'; centre: Point3; width: number; height: number }[];
}
export interface AnalyticalStorey {
  name: string;
  elevation: number;
  height: number;
  walls: readonly AnalyticalWall[];
}
export interface SpaceMesh {
  id: string;
  name: string;
  triangles: Point3[][];
  openings: (NonNullable<AnalyticalWall['openings']>[number] & { id: string })[];
}
/** All inputs to one job share an IFC Z-up frame in metres. */
export interface AnalyticalSource {
  name: string;
  storeys: readonly AnalyticalStorey[];
  hbjson?: unknown;
  spaceMeshes?: readonly SpaceMesh[];
  tolerance: number;
  shades?: readonly (readonly Point3[])[];
}
export interface AnalyticalSurface {
  id: string;
  kind: string;
  points: readonly Point3[];
  adjacent: readonly string[];
  openings?: readonly { kind: string; points: readonly Point3[] }[];
  layers?: readonly WallLayer[];
  wallId?: string;
}
export interface AnalyticalModel {
  zones: readonly {id: string; name: string; volume: number}[];
  surfaces: readonly AnalyticalSurface[];
  diagnostics: readonly string[];
  gbxml: string;
  hbjson: unknown;
}
export function buildAnalyticalModel(source: AnalyticalSource, signal: AbortSignal): Promise<AnalyticalModel> {
  return requestAnalysis('energy', JSON.stringify(source), signal);
}

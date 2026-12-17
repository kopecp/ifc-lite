/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { CfdDiagnostics, CfdResult } from './types';

/** Keep failure diagnostics available even if a service marks a defective shell as closed. */
export function canExportCfdStl(report: CfdDiagnostics): boolean {
  return report.watertight && !report.stlPrecisionError && report.volume > 0 && report.area > 0 && report.components > 0
    && report.selfIntersections === 0 && report.boundaryEdges === 0 && report.orientationErrors === 0
    && report.nonManifoldEdges === 0 && report.nonManifoldVertices === 0 && report.degenerateTriangles === 0;
}

/** An indexed work mesh remains useful for review even with open edges.
 * Write in chunks to avoid holding one huge JS string alongside the Blob. */
export function cfdObj({ origin, positions, indices }: CfdResult): Blob {
  const chunks: BlobPart[] = [`# CFD preview | local metres | Z-up\n# origin ${origin.join(' ')}\n`];
  for (const [prefix, values] of [['v', positions], ['f', indices]] as const) {
    const offset = prefix === 'v' ? 0 : 1;
    for (let start = 0; start < values.length; start += 30_000) {
      let chunk = '';
      const end = Math.min(start + 30_000, values.length);
      for (let i = start; i < end; i += 3) {
        chunk += `${prefix} ${values[i] + offset} ${values[i + 1] + offset} ${values[i + 2] + offset}\n`;
      }
      chunks.push(new TextEncoder().encode(chunk));
    }
  }
  return new Blob(chunks, { type: 'model/obj' });
}

/** Binary STL stores local metre coordinates. The companion report records its
 * origin and axes because STL itself has neither units nor georeferencing. */
export function cfdStl(result: CfdResult): Uint8Array {
  if (!canExportCfdStl(result.diagnostics)) throw new Error('CFD shell failed surface validation.');
  const { positions, indices } = result;
  if (!indices.length || indices.length % 3 || indices.length / 3 > 0xffffffff) throw new Error('Invalid shell triangle count.');
  const data = new Uint8Array(84 + indices.length / 3 * 50);
  data.set(new TextEncoder().encode('IFC Lite CFD shell | local metres | Z-up | see companion JSON report'));
  const view = new DataView(data.buffer);
  view.setUint32(80, indices.length / 3, true);
  for (let i = 0; i < indices.length; i += 3) {
    // Validate and compute normals in the precision of the STL coordinates.
    const vertex = (n: number) => positions.slice(indices[i + n] * 3, indices[i + n] * 3 + 3).map(Math.fround);
    const [a, b, c] = [vertex(0), vertex(1), vertex(2)];
    if ([a, b, c].some(point => point.length !== 3 || point.some(value => !Number.isFinite(value)))) throw new Error('Invalid shell vertex.');
    const u = b.map((value, axis) => value - a[axis]), v = c.map((value, axis) => value - a[axis]);
    const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.hypot(...normal);
    if (!length) throw new Error('Degenerate shell triangle.');
    const values = [...normal.map(value => value / length), ...a, ...b, ...c];
    values.forEach((value, offset) => view.setFloat32(84 + i / 3 * 50 + offset * 4, value, true));
  }
  return data;
}

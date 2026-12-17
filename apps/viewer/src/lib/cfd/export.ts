/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { CfdResult } from './types';

/** Binary STL stores local metre coordinates. The companion report records its
 * origin and axes because STL itself has neither units nor georeferencing. */
export function cfdStl(result: CfdResult): Uint8Array {
  if (!result.diagnostics.watertight) throw new Error('CFD shell failed edge validation.');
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

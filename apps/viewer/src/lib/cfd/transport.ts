/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { CfdMeshEdit, CfdSource } from './types';

/** Local binary transport retains Float64 positions and every source triangle.
 * The byte budget bounds memory, independently of tessellation density. */
export function encodeCfdSource(source: CfdSource | CfdMeshEdit): ArrayBuffer {
  const { positions, indices, ...metadata } = source;
  const header = new TextEncoder().encode(JSON.stringify({ ...metadata,
    positionValues: positions.length, indexValues: indices.length }));
  const start = Math.ceil((16 + header.length) / 8) * 8;
  const bytes = start + positions.length * 8 + indices.length * 4;
  if (!Number.isSafeInteger(bytes) || bytes > 512 * 1024 * 1024) {
    throw new Error('CFD source exceeds the 512 MiB local memory budget. Select fewer models.');
  }
  const buffer = new ArrayBuffer(bytes);
  new Uint8Array(buffer, 0, 8).set(new TextEncoder().encode('IFCCFD2\0'));
  new DataView(buffer).setUint32(8, header.length, true);
  new Uint8Array(buffer, 16, header.length).set(header);
  new Float64Array(buffer, start, positions.length).set(positions);
  new Uint32Array(buffer, start + positions.length * 8, indices.length).set(indices);
  return buffer;
}

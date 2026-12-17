/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { encodeCfdSource } from './transport';
import type { CfdSource } from './types';

it('binary CFD protocol preserves Float64 metric coordinates, every triangle and element provenance', () => {
  const source: CfdSource = { version: 1, positions: [0.123456789012345, 2, 3, 4, 5, 6, 7, 8, 9],
    indices: Array.from({ length: 252001 * 3 }, (_, i) => i % 3), origin: [500000, 6000000, 100],
    gapTolerance: 0, sealOpenings: true, allowWrap: false, sources: [],
    parts: [
      { firstTriangle: 0, triangleCount: 252000, ifcType: 'IfcWall', elementId: 1 },
      { firstTriangle: 252000, triangleCount: 1, ifcType: 'IfcWindow', elementId: 2, hostElementId: 1 },
    ] };
  const encoded = encodeCfdSource(source);
  assert.equal(new TextDecoder().decode(new Uint8Array(encoded, 0, 8)), 'IFCCFD2\0');
  const size = new DataView(encoded).getUint32(8, true);
  const metadata = JSON.parse(new TextDecoder().decode(new Uint8Array(encoded, 16, size)));
  assert.deepEqual(metadata.parts, source.parts);
  assert.deepEqual(metadata.origin, source.origin);
  assert.equal(metadata.gapTolerance, 0);
  assert.equal(metadata.allowWrap, false);
  assert.equal(metadata.sealOpenings, true, 'IFC sealing is independent of generic patching');
  const offset = Math.ceil((16 + size) / 8) * 8;
  assert.deepEqual(Array.from(new Float64Array(encoded, offset, metadata.positionValues)), source.positions);
  assert.deepEqual(Array.from(new Uint32Array(encoded, offset + metadata.positionValues * 8, metadata.indexValues)), source.indices);
  assert.ok(encoded.byteLength < source.indices.length * 5, 'the wire representation avoids decimal JSON overhead');
});

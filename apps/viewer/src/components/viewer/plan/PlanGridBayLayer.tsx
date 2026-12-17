/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { GridDimensionLayer } from './GridDimensionLayer';
import { editGridBay } from './plan-grid-bay-edit';
import type { GridBayDimension } from './plan-design-grid';
import type { Vec2 } from '@/lib/snap/types';

export function PlanGridBayLayer(props: { dimensions: readonly GridBayDimension[]; toScreen: (point: Vec2) => readonly [number, number] }) {
  return <GridDimensionLayer {...props} onBaySpacing={editGridBay} />;
}

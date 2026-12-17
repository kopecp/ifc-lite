/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { DetectedWall } from './detect-walls';

/**
 * Coalesce a projected wall box with existing linework. Prefer measured faces
 * for similar envelopes. If the measured line is only a thin stroke at the
 * edge of a confident wider box, replace it and any matching opposite finish.
 * A box can also recover a single interrupted run if its full width agrees.
 * Preserve measured walls that continue substantially beyond a shorter box
 * and avoid bridging separate walls on either side of an opening.
 */
export function supplementProposals(measured: DetectedWall[], boxes: DetectedWall[], scale: number) {
  const walls = [...measured];
  for (const box of boxes) {
    const axis = box.a[0] === box.b[0] ? 1 : 0, cross = 1 - axis;
    const low = (w: DetectedWall) => Math.min(w.a[axis], w.b[axis]);
    const high = (w: DetectedWall) => Math.max(w.a[axis], w.b[axis]);
    const length = high(box) - low(box);
    const covered: number[] = [];
    let keep = false, extension = false;
    for (const [i, wall] of walls.entries()) {
      if (wall.a[cross] !== wall.b[cross]) continue;
      const error = Math.abs(box.a[cross] - wall.a[cross]) * scale;
      if (error > Math.max(box.thickness, wall.thickness) * 0.55 + scale * 0.5) continue;
      const extent = high(wall) - low(wall);
      const overlap = Math.min(high(box), high(wall)) - Math.max(low(box), low(wall));
      if (overlap < Math.min(length, extent) * 0.6) continue;
      if (box.score >= 0.5 && wall.thickness <= box.thickness * 0.6 && overlap >= extent * 0.75) {
        covered.push(i);
      } else if (box.score >= 0.5 && !extension && length > extent * 1.35 && overlap >= extent * 0.8
        && error <= scale * 1.5 && Math.abs(box.thickness - wall.thickness) <= scale * 2) {
        extension = true;
        covered.push(i);
      } else {
        keep = true;
      }
    }
    if (keep) continue;
    for (let i = covered.length - 1; i >= 0; i--) walls.splice(covered[i], 1);
    walls.push(box);
  }
  return walls;
}

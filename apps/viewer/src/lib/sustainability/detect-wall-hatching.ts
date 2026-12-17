/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Evidence for diagonal infill between two long faces, sampled in bounded patches. */
export function hasWallHatching(mask: Uint8Array, width: number, height: number, horizontal: boolean,
  lo: number, hi: number, first: number, last: number): boolean {
  const acrossSize = horizontal ? height : width;
  const alongSize = horizontal ? width : height;
  const start = Math.ceil(first + 1), end = Math.floor(last - 1);
  if (end - start < 4 || hi - lo < 24) return false;
  const at = (along: number, across: number): number => {
    if (along < 0 || across < 0 || along >= alongSize || across >= acrossSize) return 0;
    return mask[horizontal ? across * width + along : along * width + across];
  };
  let texturedRows = 0, emptyRun = 0, longestEmpty = 0, diagonal = 0, samples = 0;
  const rows = Math.min(24, end - start);
  const patchSize = Math.min(32, Math.floor((hi - lo) / 4));
  for (let row = 0; row < rows; row++) {
    const across = start + Math.floor(row * (end - start) / rows);
    let ink = 0, transitions = 0, rowSamples = 0;
    for (let patch = 0; patch < 4; patch++) {
      const patchStart = Math.floor(lo + (hi - lo - patchSize) * patch / 3);
      let previous = at(patchStart, across);
      for (let offset = 0; offset < patchSize; offset++) {
        const along = patchStart + offset;
        const value = at(along, across);
        ink += value;
        transitions += Number(value !== previous);
        previous = value;
        rowSamples++;
        if (!value) continue;
        // A diagonal stroke continues diagonally but ends in both axial
        // directions. Stair treads and dense vertical bars do not qualify.
        for (const distance of [2, 3, 4]) {
          if (across + distance >= end) break;
          if (!at(along, across + distance) && !at(along + distance, across)
            && !at(along - distance, across)
            && (at(along + distance, across + distance) || at(along - distance, across + distance))) {
            diagonal++;
            break;
          }
        }
      }
    }
    const fraction = ink / rowSamples;
    const textured = fraction >= 0.06 && fraction <= 0.72 && transitions >= 4;
    texturedRows += Number(textured);
    emptyRun = fraction < 0.04 ? emptyRun + 1 : 0;
    longestEmpty = Math.max(longestEmpty, emptyRun);
    samples += rowSamples;
  }
  return texturedRows >= rows * 0.6 && longestEmpty <= Math.max(1, rows * 0.2)
    && diagonal >= samples * 0.025;
}

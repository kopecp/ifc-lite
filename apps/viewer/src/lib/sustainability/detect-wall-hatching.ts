/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Evidence for diagonal infill between two long faces, sampled in bounded patches. */
export function hasWallHatching(mask: Uint8Array, width: number, height: number, horizontal: boolean,
  lo: number, hi: number, first: number, last: number, gray: Uint8Array, known: boolean): boolean {
  const acrossSize = horizontal ? height : width;
  const alongSize = horizontal ? width : height;
  if (last - first >= 5 && hi - lo >= 24 &&
    faintHatching(gray, horizontal ? 1 : width, horizontal ? width : 1, lo, hi, first, last, known)) return true;
  const start = Math.ceil(first + 1), end = Math.floor(last - 1);
  if (end - start < 4 || hi - lo < 24) return false;
  const at = (along: number, across: number): number => {
    if (along < 0 || across < 0 || along >= alongSize || across >= acrossSize) return 0;
    return mask[horizontal ? across * width + along : along * width + across];
  };
  let texturedRows = 0, emptyRun = 0, longestEmpty = 0, diagonal = 0, samples = 0, strong = 0;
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
        if (gray[horizontal ? across * width + along : along * width + across] < 80) strong++;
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
    && diagonal >= samples * 0.025 && strong >= samples * 0.05;
}

/**
 * A scanned hatch can be so pale that thresholding removes every single line.
 * Compare the short-range luminance gradients of adjacent rows instead. A 45°
 * stroke repeats its profile one pixel to the left or right. Straight treads,
 * text, JPEG blocks and broad washes don't have one consistent shifted peak.
 * Clipping gradients stops dark ink crossing the wall from dominating grey ink.
 */
function faintHatching(gray: Uint8Array, along: number, across: number,
  lo: number, hi: number, first: number, last: number, known: boolean): boolean {
  const delta = (p: number) => Math.max(-44, Math.min(44, gray[p + along] - gray[p]));
  const rows = Math.min(24, last - first - 1);
  const stride = Math.max(1, Math.ceil((hi - lo - 3) / 128));
  let positive = 0, negative = 0, flat = 0, gap = 0, gradients = 0, total = 0;
  for (let r = 0; r < rows; r++) {
    const row = first + Math.floor(r * (last - first - 1) / rows);
    let left = 0, right = 0, straight = 0, power = 0, nextPower = 0, samples = 0;
    for (let x = lo + 1; x < hi - 2; x += stride) {
      const p = row * across + x * along;
      const d = delta(p), e = delta(p + across);
      if (Math.abs(d) > 15) gradients++;
      total++;
      left += d * delta(p + across - along);
      straight += d * e;
      right += d * delta(p + across + along);
      power += d * d;
      nextPower += e * e;
      samples++;
    }
    flat = Math.min(power, nextPower) < samples * 64 ? flat + 1 : 0;
    gap = Math.max(gap, flat);
    if (flat) continue;
    const norm = Math.sqrt(power * nextPower);
    // Text may occupy a few rows of the core. Keep a strong, consistently
    // asymmetric diagonal response even when crossing strokes are present.
    const required = Math.max(norm * 0.12, straight - norm * 0.32);
    if (left > required && left - right > norm * 0.4) positive++;
    if (right > required && right - left > norm * 0.4) negative++;
  }
  return gradients >= total * 0.3 && gap <= Math.max(1, rows * 0.3)
    && (known || Math.max(positive, negative) >= rows * 0.5);
}

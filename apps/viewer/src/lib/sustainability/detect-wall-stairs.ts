/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Repeated narrow strokes on stair flights can look like pairs of wall faces.
 * Require five regularly spaced treads straddling a short proposal's centre.
 * The perpendicular pass catches slope arrows crossing the treads. */
export function withinStairFlight(gray: Uint8Array, width: number, height: number,
  x: number, y: number, scale: number): boolean {
  const metre = 1 / scale;
  if (metre < 16 || metre > 128) return false;
  const half = Math.round(metre * 0.32);
  const reach = Math.round(metre * 1.65);
  const check = (pos: number, stripe: number, size: number, limit: number, along: number, across: number) => {
    if (pos < half || pos + half >= size) return false;
    const peaks: number[] = [];
    let start = -1;
    for (let i = Math.max(0, stripe - reach); i < Math.min(limit, stripe + reach); i++) {
      let n = 0;
      for (let j = pos - half; j <= pos + half; j++) {
        if (gray[i * across + j * along] < 205) n++;
      }
      if (n > (2 * half + 1) * 0.65) {
        if (start === -1) start = i;
        continue;
      }
      if (start === -1) continue;
      if (i - start <= Math.max(2, metre * 0.1)) peaks.push((start + i) / 2);
      start = -1;
    }
    for (let i = 4; i < peaks.length; i++) {
      const pitch = (peaks[i] - peaks[i - 4]) / 4;
      if (pitch < metre * 0.21 || pitch > metre * 0.36
        || peaks[i - 4] > stripe || peaks[i] < stripe) continue;
      const regular = [1, 2, 3].every(j => Math.abs(peaks[i - j] - (peaks[i] - pitch * j)) < Math.max(1, pitch * 0.2));
      if (regular) return true;
    }
    return false;
  };
  return check(Math.floor(x), Math.floor(y), width, height, 1, width)
    || check(Math.floor(y), Math.floor(x), height, width, width, 1);
}

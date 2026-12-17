/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { hasWallHatching } from './detect-wall-hatching';
import { withinStairFlight } from './detect-wall-stairs';

/** Local raster heuristic. Its output needs visual review before IFC authoring. */
export interface DetectedWall {
  a: readonly [number, number];
  b: readonly [number, number];
  thickness: number;
  score: number;
}

export interface DetectionInput {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  metresPerPixel: number;
  minLength: number;
  minThickness: number;
  maxThickness: number;
  threshold: number;
}

interface Band {
  lo: number;
  hi: number;
  first: number;
  last: number;
  hits: number;
  quality: number;
}

interface Candidate {
  horizontal: boolean;
  lo: number;
  hi: number;
  centre: number;
  thickness: number;
  score: number;
  faces?: readonly [Band, Band];
}

interface Budget {
  truncated: boolean;
  pairChecks: number;
}

const MAX_EDGE = 3072;
const MAX_BANDS = 12_000;
// Reserve equal work for both directions, within the original aggregate caps.
const MAX_PAIR_CHECKS_PER_AXIS = 100_000;
const MAX_CANDIDATES_PER_AXIS = 2_000;
const MAX_WALLS = 200;
const MAX_HATCH_CHECKS_PER_AXIS = 1_000;
const centre = (band: Band): number => (band.first + band.last) / 2;
const quality = (band: Band): number => band.quality / (band.last - band.first);
const overlap = (a: Band | Candidate, b: Band | Candidate): number => Math.max(0, Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo));

function validate(input: DetectionInput): void {
  const { width, height, rgba, threshold } = input;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
    || width > MAX_EDGE || height > MAX_EDGE) {
    throw new RangeError(`Wall detection needs integer image dimensions between 1 and ${MAX_EDGE}.`);
  }
  if (rgba.length !== width * height * 4) throw new RangeError('RGBA length does not match image dimensions.');
  for (const key of ['metresPerPixel', 'minLength', 'minThickness', 'maxThickness'] as const) {
    if (!Number.isFinite(input[key]) || input[key] <= 0) throw new RangeError(`${key} must be finite and positive.`);
  }
  if (input.maxThickness < input.minThickness) throw new RangeError('maxThickness must be at least minThickness.');
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 255) throw new RangeError('threshold must be between 0 and 255.');
}

/** Composite transparent source pixels onto white before thresholding. */
function darkPixels(input: DetectionInput) {
  const mask = new Uint8Array(input.width * input.height);
  const gray = new Uint8Array(mask.length);
  for (let pixel = 0, offset = 0; pixel < mask.length; pixel++, offset += 4) {
    const luminance = (77 * input.rgba[offset] + 150 * input.rgba[offset + 1] + 29 * input.rgba[offset + 2]) / 256;
    const value = 255 - (255 - luminance) * input.rgba[offset + 3] / 255;
    gray[pixel] = Math.round(value);
    mask[pixel] = value < 255 && value <= input.threshold && input.rgba[offset + 3] > 0 ? 1 : 0;
  }
  return { mask, gray, width: input.width, height: input.height };
}

/** Sweep long runs into bands. One missing transverse pixel row is tolerated. */
function collectBands(mask: Uint8Array, width: number, height: number, horizontal: boolean,
  minLength: number, gap: number, budget: Budget): Band[] {
  const along = horizontal ? width : height;
  const across = horizontal ? height : width;
  const bands: Band[] = [];
  let active: Band[] = [];
  const finish = (band: Band) => {
    if (bands.length < MAX_BANDS) bands.push(band);
    else budget.truncated = true;
  };
  for (let stripe = 0; stripe < across; stripe++) {
    const runs: Array<{ lo: number; hi: number; quality: number }> = [];
    let start = -1, last = -1, count = 0;
    const emit = () => {
      if (start >= 0 && last + 1 - start >= minLength) {
        runs.push({ lo: start, hi: last + 1, quality: count / (last + 1 - start) });
      }
      start = -1;
      count = 0;
    };
    for (let position = 0; position < along; position++) {
      const index = horizontal ? stripe * width + position : position * width + stripe;
      if (mask[index]) {
        if (start < 0) start = position;
        last = position;
        count++;
      } else if (start >= 0 && position - last > gap) emit();
    }
    emit();
    const next: Band[] = [];
    const used = new Set<Band>();
    let cursor = 0;
    for (const run of runs) {
      while (cursor < active.length && active[cursor].hi <= run.lo) cursor++;
      let match: Band | undefined;
      let best = 0;
      for (let i = cursor; i < active.length && active[i].lo < run.hi; i++) {
        const band = active[i];
        if (used.has(band)) continue;
        const common = Math.min(band.hi, run.hi) - Math.max(band.lo, run.lo);
        // Restrict both spans so a crossbar cannot swallow several wall runs.
        if (common >= minLength && common >= 0.65 * Math.max(band.hi - band.lo, run.hi - run.lo) && common > best) {
          match = band;
          best = common;
        }
      }
      if (match) {
        used.add(match);
        match.lo = Math.max(match.lo, run.lo);
        match.hi = Math.min(match.hi, run.hi);
        match.last = stripe + 1;
        match.hits++;
        match.quality += run.quality;
        next.push(match);
      } else next.push({ ...run, first: stripe, last: stripe + 1, hits: 1 });
    }
    for (const band of active) {
      if (used.has(band)) continue;
      if (stripe - band.last < 1) next.push(band);
      else finish(band);
    }
    active = next.sort((a, b) => a.lo - b.lo);
    if (budget.truncated) break;
  }
  for (const band of active) finish(band);
  return bands;
}

function candidatesFromBands(bands: Band[], horizontal: boolean, minLength: number,
  minThickness: number, maxThickness: number, candidates: Candidate[], budget: Budget,
  raster: ReturnType<typeof darkPixels>): void {
  const add = (candidate: Candidate) => {
    // Very short, wide marks are more often symbols or text than wall runs.
    if (candidate.hi - candidate.lo < Math.max(minLength, candidate.thickness * (candidate.faces ? 2 : 3))) return false;
    if (candidates.length >= MAX_CANDIDATES_PER_AXIS) {
      budget.truncated = true;
      return false;
    }
    candidates.push(candidate);
    return true;
  };
  // A wide hatched core takes precedence over its thin finish strips. Require
  // interior diagonal evidence, so empty spaces between adjacent walls survive.
  const faces = bands.filter(band => band.last - band.first <= Math.max(3, maxThickness * 0.25)
    && quality(band) >= 0.8).sort((a, b) => centre(a) - centre(b));
  let hatchChecks = 0;
  for (let i = 0; i < faces.length; i++) {
    for (let j = i + 1; j < faces.length; j++) {
      if (++budget.pairChecks > MAX_PAIR_CHECKS_PER_AXIS) { budget.truncated = true; break; }
      const first = faces[i], second = faces[j];
      const thickness = centre(second) - centre(first);
      if (thickness > maxThickness) break;
      const lo = Math.max(first.lo, second.lo), hi = Math.min(first.hi, second.hi);
      if (thickness < Math.max(6, minThickness) || hi - lo < Math.max(minLength, thickness * 2)
        || hi - lo < Math.min(first.hi - first.lo, second.hi - second.lo) * 0.6) continue;
      if (++hatchChecks > MAX_HATCH_CHECKS_PER_AXIS) { budget.truncated = true; break; }
      const mid = (centre(first) + centre(second)) / 2;
      const known = candidates.some(w => w.faces && Math.abs(mid - w.centre) <= 0.75
        && Math.abs(w.thickness - thickness) <= 1 && Math.max(lo - w.hi, w.lo - hi) <= thickness * 3);
      if (hasWallHatching(raster.mask, raster.width, raster.height, horizontal,
        lo, hi, first.last, second.first, raster.gray, known)) {
        // A T junction interrupts one face while the opposite face continues.
        // Require an identical continuous stroke, so a door in both faces stays open.
        const extension = candidates.find(w => w.faces && (w.faces[0] === first || w.faces[1] === second)
          && Math.abs(mid - w.centre) <= 0.75 && Math.abs(w.thickness - thickness) <= 1
          && Math.max(lo - w.hi, w.lo - hi) <= thickness * 1.8);
        if (extension) {
          extension.lo = Math.min(lo, extension.lo);
          extension.hi = Math.max(hi, extension.hi);
        } else add({ horizontal, lo, hi, centre: mid, thickness, score: 0.99, faces: [first, second] });
      }
    }
    if (hatchChecks > MAX_HATCH_CHECKS_PER_AXIS || budget.pairChecks > MAX_PAIR_CHECKS_PER_AXIS) break;
  }
  const hatched = candidates.slice().sort((a, b) => b.thickness - a.thickness);
  candidates.length = 0;
  for (const candidate of hatched) {
    if (!candidates.some(other => encloses(other, candidate))) candidates.push(candidate);
  }
  for (const band of bands) {
    const thickness = band.last - band.first;
    if (band.hits >= 2 && thickness >= minThickness && thickness <= maxThickness && quality(band) >= 0.8) {
      add({ horizontal, lo: band.lo, hi: band.hi, centre: centre(band), thickness,
        score: Math.min(0.98, 0.55 + 0.3 * quality(band) + 0.1 * Math.min(1, (band.hi - band.lo) / (thickness * 12))) });
    }
  }
  // Thin boundary strokes can describe an unfilled wall. The separation of
  // their centre lines is the proposed thickness, in source pixels here.
  const edgeLimit = Math.max(2, Math.min(minThickness * 0.75, maxThickness * 0.2));
  const edges = bands.filter(band => band.last - band.first <= edgeLimit && quality(band) >= 0.8
    && (band.hits < 2 || band.last - band.first < minThickness))
    .sort((a, b) => centre(a) - centre(b));
  // Prefer the nearest eligible face. Reusing the same stroke over the same
  // interval creates phantom walls spanning several adjacent parallel strokes.
  // Disjoint intervals remain available for boundaries interrupted by openings.
  const paired = new Map<Band, Array<{ lo: number; hi: number }>>();
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      if (++budget.pairChecks > MAX_PAIR_CHECKS_PER_AXIS || candidates.length >= MAX_CANDIDATES_PER_AXIS) {
        budget.truncated = true;
        return;
      }
      const first = edges[i], second = edges[j];
      const thickness = centre(second) - centre(first);
      if (thickness > maxThickness) break;
      if (thickness < Math.max(2, minThickness)) continue;
      const common = overlap(first, second);
      const shorter = Math.min(first.hi - first.lo, second.hi - second.lo);
      const longer = Math.max(first.hi - first.lo, second.hi - second.lo);
      if (common < minLength || common < shorter * 0.8 || common < longer * 0.4) continue;
      const endpointError = Math.min(Math.abs(first.lo - second.lo), Math.abs(first.hi - second.hi));
      if (endpointError > Math.max(3, thickness * 1.5)) continue;
      const interval = { lo: Math.max(first.lo, second.lo), hi: Math.min(first.hi, second.hi) };
      if ([first, second].some(edge => paired.get(edge)?.some(previous =>
        Math.min(previous.hi, interval.hi) - Math.max(previous.lo, interval.lo) > common * 0.2))) continue;
      const added = add({ horizontal, ...interval,
        centre: (centre(first) + centre(second)) / 2, thickness,
        score: Math.min(0.95, 0.45 + 0.2 * Math.min(quality(first), quality(second))
          + 0.2 * common / longer + 0.1 * Math.max(0, 1 - endpointError / Math.max(3, thickness * 1.5))) });
      if (added) {
        for (const edge of [first, second]) {
          const intervals = paired.get(edge) ?? [];
          intervals.push(interval);
          paired.set(edge, intervals);
        }
      }
    }
  }
}

function uniqueCandidates(candidates: Candidate[], budget: Budget): Candidate[] {
  candidates.sort((a, b) => b.score - a.score || (b.hi - b.lo) - (a.hi - a.lo)
    || Number(b.horizontal) - Number(a.horizontal) || a.centre - b.centre || a.lo - b.lo);
  const accepted: Candidate[] = [];
  for (const candidate of candidates) {
    if (accepted.some(other => other.faces && encloses(other, candidate))) continue;
    if (accepted.some(other => other.horizontal === candidate.horizontal
      && Math.abs(other.centre - candidate.centre) <= Math.max(1, Math.min(other.thickness, candidate.thickness) * 0.4)
      && overlap(other, candidate) >= 0.8 * Math.min(other.hi - other.lo, candidate.hi - candidate.lo))) continue;
    if (accepted.length === MAX_WALLS) {
      budget.truncated = true;
      break;
    }
    accepted.push(candidate);
  }
  return accepted;
}

function encloses(outer: Candidate, inner: Candidate): boolean {
  return outer.horizontal === inner.horizontal
    && inner.centre - inner.thickness / 2 >= outer.centre - outer.thickness / 2 - 2
    && inner.centre + inner.thickness / 2 <= outer.centre + outer.thickness / 2 + 2
    && overlap(outer, inner) >= (inner.hi - inner.lo) * (inner.thickness < outer.thickness / 2 ? 0.5 : 0.8);
}

/** Join nearby perpendicular ends at their axis intersection, including T ends. */
function joinAxes(candidates: Candidate[], minLength: number, gap: number): Candidate[] {
  const joined = candidates.map(candidate => ({ ...candidate }));
  const nearest = candidates.map(() => [Infinity, Infinity]);
  // At most MAX_WALLS squared comparisons, using original endpoints throughout
  // so a succession of nearby junctions cannot drag an endpoint across the plan.
  for (let i = 0; i < candidates.length; i++) {
    const wall = candidates[i];
    for (const crossing of candidates) {
      if (wall.horizontal === crossing.horizontal) continue;
      const reach = Math.min(Math.max(2, crossing.thickness * 0.6 + gap), (wall.hi - wall.lo) * 0.25);
      const otherReach = Math.min(Math.max(2, wall.thickness * 0.6 + gap), (crossing.hi - crossing.lo) * 0.25);
      if (wall.centre < crossing.lo - otherReach || wall.centre > crossing.hi + otherReach) continue;
      for (const [end, index] of [['lo', 0], ['hi', 1]] as const) {
        const distance = Math.abs(wall[end] - crossing.centre);
        if (distance <= reach && distance < nearest[i][index]) {
          joined[i][end] = crossing.centre;
          nearest[i][index] = distance;
        }
      }
    }
  }
  return joined.filter(wall => wall.hi - wall.lo >= Math.max(minLength, wall.thickness * (wall.faces ? 2 : 3)));
}

/**
 * Detect horizontal/vertical filled bands and paired boundary strokes.
 * Pixel coordinates use image edges (pixel centres are at x + .5, y + .5).
 * Limits return truncated=true; invalid inputs throw before scanning. This is
 * synchronous by design for a worker, whose termination provides cancellation.
 */
export function detectWalls(input: DetectionInput): { walls: DetectedWall[]; truncated: boolean } {
  validate(input);
  const raster = darkPixels(input);
  // Subpixel thickness cannot be recovered, and runs below eight pixels are
  // deliberately rejected to suppress glyph fragments at low resolution.
  const minLength = Math.max(8, input.minLength / input.metresPerPixel);
  const minThickness = input.minThickness / input.metresPerPixel;
  const maxThickness = input.maxThickness / input.metresPerPixel;
  const gap = Math.min(3, Math.max(1, Math.floor(minThickness * 0.15)));
  const budget: Budget = { truncated: false, pairChecks: 0 };
  const candidates: Candidate[] = [];
  for (const horizontal of [true, false]) {
    const axisBudget: Budget = { truncated: false, pairChecks: 0 };
    const axisCandidates: Candidate[] = [];
    const bands = collectBands(raster.mask, input.width, input.height, horizontal, minLength, gap, axisBudget);
    candidatesFromBands(bands, horizontal, minLength, minThickness, maxThickness, axisCandidates, axisBudget, raster);
    candidates.push(...axisCandidates);
    budget.truncated ||= axisBudget.truncated;
  }
  const compact = uniqueCandidates(candidates, budget).filter(w => {
    if ((w.hi - w.lo) * input.metresPerPixel > 1.8) return true;
    const mid = (w.lo + w.hi) / 2;
    return !withinStairFlight(raster.gray, raster.width, raster.height,
      w.horizontal ? mid : w.centre, w.horizontal ? w.centre : mid, input.metresPerPixel);
  });
  const walls = joinAxes(compact, minLength, gap).map((candidate): DetectedWall => ({
    a: candidate.horizontal ? [candidate.lo, candidate.centre] : [candidate.centre, candidate.lo],
    b: candidate.horizontal ? [candidate.hi, candidate.centre] : [candidate.centre, candidate.hi],
    thickness: candidate.thickness * input.metresPerPixel,
    score: candidate.score,
  }));
  return { walls, truncated: budget.truncated };
}

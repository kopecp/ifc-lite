/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import type { WallLayer } from './review-geometry';
import { MAX_REVIEW_WALLS, type EditorState, type EditorWall } from './review-editing';

export interface ReviewSettings { thickness: number; height?: number; snap: boolean; ortho: boolean; tolerance: number; layered: boolean; showText: boolean }
export const initialReviewSettings: ReviewSettings = { thickness: 0.2, snap: true, ortho: false, tolerance: 0.1, layered: false, showText: true };
export interface ReviewDraft { version: 1; signature: string; state: EditorState; settings: ReviewSettings }
const prefix = 'ifc-lite:wall-review:1:';
function signature(reference: RegisteredAppearanceReference) {
  return JSON.stringify([reference.assetId, reference.cornersIfcWorld, reference.pdf?.documentSha256, reference.pdf?.recipe]);
}
export class ChangedDrawingDraft extends Error {}

/** Draft axes are normalized to the image. A move, rotation about +Z or storey
 * change preserves them, but a scale, reflection, crop or source change doesn't.
 * Only session drafts may follow a rigid move. Project imports always verify
 * the original, exact quad before the first byte enters session storage. */
function followsSheet(reference: RegisteredAppearanceReference, previous: string): boolean {
  const saved: unknown = JSON.parse(previous);
  if (!Array.isArray(saved) || saved.length !== 4) return false;
  const [asset, before, digest, recipe] = saved;
  const after = reference.cornersIfcWorld;
  if (JSON.stringify([asset, after, digest, recipe]) !== signature(reference)
    || !Array.isArray(before) || before.length !== 4
    || !before.every(point => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite))) return false;
  const [start, end] = before;
  const angle = Math.atan2(after[1][1] - after[0][1], after[1][0] - after[0][0])
    - Math.atan2(end[1] - start[1], end[0] - start[0]);
  const c = Math.cos(angle), s = Math.sin(angle);
  return after.every(([x, y, z], i) => {
    const dx = before[i][0] - start[0], dy = before[i][1] - start[1];
    return Math.hypot(x - after[0][0] - (c * dx - s * dy), y - after[0][1] - (s * dx + c * dy),
      z - after[0][2], before[i][2] - start[2]) < 1e-6;
  });
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid wall review draft.');
  return value as Record<string, unknown>;
}
function number(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error('Invalid wall review number.');
  return value;
}
function bool(value: unknown): boolean { if (typeof value !== 'boolean') throw new Error('Invalid wall review setting.'); return value; }
function short(value: unknown): string { if (typeof value !== 'string' || value.length < 1 || value.length > 200) throw new Error('Invalid wall review name.'); return value; }
function point(value: unknown): readonly [number, number] {
  if (!Array.isArray(value) || value.length !== 2) throw new Error('Invalid wall endpoint.');
  return [number(value[0], 0, 1), number(value[1], 0, 1)];
}
function layer(value: unknown): WallLayer {
  const v = record(value);
  return { name: short(v.name), thickness: number(v.thickness, 0.001, 20),
    ...(v.conductivity === undefined ? {} : { conductivity: number(v.conductivity, 0.001, 1000) }) };
}
function wall(value: unknown): EditorWall {
  const v = record(value), a = point(v.a), b = point(v.b), thickness = number(v.thickness, 0.01, 20);
  if (a[0] === b[0] && a[1] === b[1]) throw new Error('A wall review axis cannot have zero length.');
  let layers: WallLayer[] | undefined;
  if (v.layers !== undefined) {
    if (!Array.isArray(v.layers) || !v.layers.length || v.layers.length > 20) throw new Error('A wall supports between 1 and 20 layers.');
    layers = v.layers.map(layer);
    if (Math.abs(layers.reduce((sum, item) => sum + item.thickness, 0) - thickness) > 1e-6) throw new Error('Layer thicknesses do not match the wall.');
  }
  return { id: short(v.id), a, b, thickness, score: number(v.score, 0, 1), include: bool(v.include), ...(layers ? { layers } : {}) };
}
/** Untrusted working-project JSON is copied field by field; no executable or
 * opaque payload is retained. The image digest AND calibrated quad must match. */
export function validateDraft(reference: RegisteredAppearanceReference, draft: unknown): ReviewDraft {
  const v = record(draft), state = record(v.state), settings = record(v.settings);
  if (v.version !== 1 || v.signature !== signature(reference)) throw new Error('This wall draft belongs to another drawing or calibration.');
  if (!Array.isArray(state.walls) || state.walls.length > MAX_REVIEW_WALLS || !Array.isArray(state.selected)
    || state.selected.length > MAX_REVIEW_WALLS) throw new Error('Too many walls in this review draft.');
  const walls = state.walls.map(wall), ids = new Set(walls.map(item => item.id));
  if (ids.size !== walls.length) throw new Error('Duplicate wall identifiers in review draft.');
  const selected = state.selected.map(short);
  if (selected.some(id => !ids.has(id))) throw new Error('The review selection refers to a missing wall.');
  return { version: 1, signature: v.signature, state: { walls, selected: [...new Set(selected)] }, settings: {
    thickness: number(settings.thickness, 0.01, 20), snap: bool(settings.snap), ortho: bool(settings.ortho),
    tolerance: number(settings.tolerance, 0.001, 10), layered: bool(settings.layered), showText: bool(settings.showText),
    ...(settings.height === undefined ? {} : { height: number(settings.height, 0.01, 1000) }),
  } };
}
export function exportDraft(reference: RegisteredAppearanceReference): ReviewDraft | undefined {
  const raw = sessionStorage.getItem(prefix + reference.id);
  if (raw === null) return;
  if (raw.length > 1_000_000) throw new Error('The saved wall draft exceeds its size limit.');
  const draft = record(JSON.parse(raw));
  const current = signature(reference);
  if (typeof draft.signature === 'string' && draft.signature !== current) {
    if (!followsSheet(reference, draft.signature)) {
      throw new ChangedDrawingDraft('The previous wall review uses a different image or calibration. Undo the drawing change before editing walls to recover it.');
    }
    draft.signature = current;
  }
  return validateDraft(reference, draft);
}

/** Opening a revision may replace a same-ID drawing at a different scale.
 * On failed publication restore its exact session data, not a recalibration. */
export function draftRollback(reference: RegisteredAppearanceReference): () => void {
  const key = prefix + reference.id;
  const raw = sessionStorage.getItem(key);
  return () => { if (raw === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, raw); };
}
export function importDraft(reference: RegisteredAppearanceReference, draft: unknown): void {
  const owned = validateDraft(reference, draft);
  sessionStorage.setItem(prefix + reference.id, JSON.stringify(owned));
}
export function saveDraft(reference: RegisteredAppearanceReference, state: EditorState, settings: ReviewSettings): void {
  importDraft(reference, { version: 1, signature: signature(reference), state, settings });
}
export function clearDraft(reference: RegisteredAppearanceReference): void { sessionStorage.removeItem(prefix + reference.id); }

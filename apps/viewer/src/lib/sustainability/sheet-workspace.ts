/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { create } from 'zustand';
import { useViewerStore } from '@/store';
import { mutationDenial } from '@/store/mutation-permission';
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import { useEngineeringPane } from './engineering-pane';
import { closeWallReview } from './wall-review-workspace';
import { resolveSheetLevel, sheetLevels } from './sheet-levels';

export type SheetUV = readonly [number, number];
export interface SheetTransform { x: number; y: number; rotation: number }
export interface SheetWorkspace {
  referenceId: string | null;
  preview: RegisteredAppearanceReference | null;
  transform: SheetTransform | null;
  picking: 'a' | 'b' | null;
  points: readonly [SheetUV | null, SheetUV | null];
  onTransform(value: SheetTransform): void;
  onPick(point: SheetUV): void;
  onCancelPick(): void;
}

/** Only the transient link between Plan and its inspector. The reference
 * command still owns validation, asset leases, undo and publication. */
export const useSheetWorkspace = create<SheetWorkspace>(() => ({
  referenceId: null, preview: null, transform: null, picking: null, points: [null, null],
  onTransform: () => undefined, onPick: () => undefined, onCancelPick: () => undefined,
}));

function showInspector() {
  const state = useViewerStore.getState();
  if (state.storeyManagerOpen) state.setStoreyManagerOpen(false);
  state.showWorkspacePanel('model', 'programmatic');
}

export function showSheets(mode: 'add' | 'browse') {
  showInspector();
  useEngineeringPane.setState({ pane: { kind: 'sheets', mode } });
}

export function openSheetEditor(id: string) {
  const state = useViewerStore.getState();
  const record = state.appearanceReferences.get(id);
  const session = state.session;
  if (!session || !record || session.activeCommandId || state.collabRoomId || mutationDenial(state, session.modelId)) return;
  showInspector();
  const pane = useEngineeringPane.getState().pane;
  if (pane?.kind === 'sheets' && pane.mode === 'edit' && pane.id === id) return;
  const level = resolveSheetLevel(record, sheetLevels(state));
  closeWallReview();
  if (level && session.storeyId !== level.storeyId) state.setSessionStorey(level.storeyId);
  state.selectAppearanceReference(id);
  useEngineeringPane.setState({ pane: record.locked ? { kind: 'sheets', mode: 'browse' } : { kind: 'sheets', mode: 'edit', id } });
}

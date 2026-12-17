/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { create } from 'zustand';
import type { Loader } from '@/lib/working-project/project';
import { closeWallReview } from './wall-review-workspace';

type Pane = { kind: 'cfd' | 'analytical' } | { kind: 'project'; load: Loader }
  | { kind: 'sheets'; mode: 'add' | 'browse' } | { kind: 'sheets'; mode: 'edit'; id: string }
  | { kind: 'guide'; topic: 'cfd' | 'sustainability' };

/** View state only. The project, IFC edits and wall drafts have their own owners. */
export const useEngineeringPane = create<{ pane: Pane | null }>(() => ({ pane: null }));
export function closeEngineeringPane() { useEngineeringPane.setState({ pane: null }); }
export function toggleEngineeringPane(next: Pane) {
  const active = useEngineeringPane.getState().pane;
  if (active?.kind === next.kind && (next.kind !== 'guide' || active.kind === 'guide' && active.topic === next.topic)) {
    closeEngineeringPane();
    return;
  }
  closeWallReview();
  useEngineeringPane.setState({ pane: next });
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { create } from 'zustand';

/** Transient tool visibility only. IFC and review drafts retain their canonical owners. */
export const useWallReviewWorkspace = create<{
  open: boolean; referenceId?: string; manual: boolean; generation: number;
}>(() => ({ open: false, manual: false, generation: 0 }));

export function openWallReview(referenceId?: string, manual = false): void {
  useWallReviewWorkspace.setState(state => ({ open: true, referenceId, manual, generation: state.generation + 1 }));
}

/** Every accepted pointer gesture/field edit has already saved its reference-scoped draft. */
export function closeWallReview(): void { useWallReviewWorkspace.setState({ open: false }); }

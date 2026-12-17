/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { closeEngineeringPane } from './engineering-pane';
import { closeWallReview } from './wall-review-workspace';
import { useViewerStore } from '@/store';
import { sheetLevels } from './sheet-levels';
import { showSheets } from './sheet-workspace';
import { openStoreyManager } from '@/lib/storeys/storey-manager-open';
import { mutationDenial } from '@/store/mutation-permission';
import { resolve as t } from '@/i18n/registry';

/** Use the existing authoring session; never create a second project or level state. */
export function openSustainabilityLevels(): void {
  const state = useViewerStore.getState();
  if (!state.enterModelWorkspace()) return;
  closeEngineeringPane();
  closeWallReview();
  openStoreyManager(useViewerStore.getState());
}

/** Use the live Plan and its storey switcher for placement and later edits. */
export function openStoreyPdfReference(): void {
  const state = useViewerStore.getState();
  if (state.collabRoomId) throw new Error(t('appearance.reference.leaveRoom'));
  if (!state.enterModelWorkspace()) return;
  const current = useViewerStore.getState();
  const session = current.session;
  if (!session || session.storeyId === null) throw new Error(t('modelWorkspace.storey.none'));
  const denial = mutationDenial(current, session.modelId);
  if (denial) throw new Error(denial);
  if (!sheetLevels(current).some(level => level.storeyId === session.storeyId)) throw new Error(t('modelWorkspace.storey.none'));
  closeWallReview();
  current.endCommand('switch');
  current.setSessionStorey(session.storeyId);
  if (current.modelLayout !== 'split' && current.modelLayout !== 'plan') current.setModelLayout('plan');
  showSheets(current.appearanceReferences.size ? 'browse' : 'add');
}

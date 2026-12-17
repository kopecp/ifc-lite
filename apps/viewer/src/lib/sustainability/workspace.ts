/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { closeEngineeringPane } from './engineering-pane';
import { closeWallReview } from './wall-review-workspace';
import { useViewerStore } from '@/store';
import { buildStoreyWorkplane, isWorkplane } from '@/lib/commands/modeling/workplane';
import { totalYupOffset, viewerToIfcAxes } from '@/lib/geo/coordinate-frame';
import { placementFrameCoordinateInfo } from '@/lib/model-placement/persistence';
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

/** Freeze the active storey's floor in the existing calibrated reference workflow. */
export function openStoreyPdfReference(): void {
  const state = useViewerStore.getState();
  if (state.collabRoomId) throw new Error(t('appearance.reference.leaveRoom'));
  if (!state.enterModelWorkspace()) return;
  closeEngineeringPane();
  closeWallReview();
  const current = useViewerStore.getState();
  const session = current.session;
  if (!session || session.storeyId === null) throw new Error(t('modelWorkspace.storey.none'));
  const denial = mutationDenial(current, session.modelId);
  if (denial) throw new Error(denial);
  // Use the floor, independent of the current tool's roof/workplane offset.
  const plane = buildStoreyWorkplane(current, session.modelId, session.storeyId, 0);
  if (!isWorkplane(plane)) throw new Error(plane.refused);
  // Point A starts at the storey origin and A→B follows its local X axis.
  // Undo the renderer's rebase exactly once, in the shared workspace frame.
  const { origin, u } = plane.plane;
  const offset = totalYupOffset(placementFrameCoordinateInfo(current));
  const anchor = viewerToIfcAxes({ x: origin[0] + offset.x, y: origin[1] + offset.y, z: origin[2] + offset.z });
  const direction = viewerToIfcAxes({ x: u[0], y: u[1], z: u[2] });
  current.requestAppearanceReference({ settings: {
    kind: 'planar', plane: 'xy', offsetU: anchor.x, offsetV: anchor.y, offsetW: anchor.z,
    rotationDegrees: Math.atan2(direction.y, direction.x) * 180 / Math.PI, repeatS: false, repeatT: false,
  } });
  current.openPanelInHome('appearance', 'programmatic');
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useShallow } from 'zustand/react/shallow';
import { useViewerStore } from '@/store';
import { useTranslation } from '@/i18n';
import { useWebGPU } from '@/hooks/useWebGPU';
import { useMutationDenialReason } from '@/hooks/useMutationDenialReason';
import { mutationDenialKey } from '@/store/mutation-permission';
import { modelWorkspaceTarget } from '@/lib/commands/modeling/workspace-target';
import { surfaceCommand, type SurfaceCommandId } from '../../surface-command-registry';
import { paletteAvailability } from '../../palette-availability';
import { useMountedFileHost, getMountedFileHost } from '../../toolbar/mounted-file-host';
import { RibbonCommandLargeButton, RibbonCommandSmallButton, type RibbonCommandButtonProps } from '../command-button';

/** These shortcuts share the palette's prerequisites and the active toolbar's loader. */
export function EngineeringCommandButton({ commandId, icon, large = false, writesModel = false }: {
  commandId: SurfaceCommandId; icon: RibbonCommandButtonProps['icon']; large?: boolean; writesModel?: boolean;
}) {
  const { t } = useTranslation();
  useWebGPU();
  useViewerStore(useShallow(s => [s.models, s.ifcDataStore, s.loading, s.session, s.workspaceMode,
    s.collabRole, s.collabRoomId, s.mutationVersion, s.modelPlacement, s.selectedEntityId, s.selectedEntityIds, s.activeModelId]));
  const fileHost = useMountedFileHost();
  // The commands enter Model mode themselves; all other write locks still apply.
  const state = useViewerStore.getState();
  const targetModelId = writesModel ? (state.session ?? modelWorkspaceTarget(state))?.modelId : undefined;
  const denial = useMutationDenialReason(targetModelId, 'data');
  const context = {
    ...fileHost,
    fileHostIsCurrent: () => fileHost !== null && getMountedFileHost() === fileHost,
  };
  const availability = paletteAvailability(surfaceCommand(commandId, 'ribbon'), { ...context, surface: 'ribbon' });
  const reason = writesModel && denial ? mutationDenialKey(denial)
    : availability.status === 'disabled' ? availability.reasonKey : null;
  const Button = large ? RibbonCommandLargeButton : RibbonCommandSmallButton;
  return <Button commandId={commandId} icon={icon} commandContext={context}
    aria-disabled={reason ? true : undefined} tooltip={reason ? t(reason) : undefined} />;
}

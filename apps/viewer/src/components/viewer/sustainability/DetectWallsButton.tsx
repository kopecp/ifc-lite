/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { Drawing, Search } from '@/icons';
import { registerEnglish, useTranslation } from '@/i18n';
import { wallReviewEn } from '@/i18n/catalogues/wall-review.en';
import { Button } from '@/components/ui/button';
import { openWallReview } from '@/lib/sustainability/wall-review-workspace';
import { closeEngineeringPane } from '@/lib/sustainability/engineering-pane';
import { useViewerStore } from '@/store';
import { isSurfaceCommandAvailable } from '../surface-command-features';
import { RibbonCommandLargeButton } from '../ribbon/command-button';

registerEnglish(wallReviewEn);

/** Open on the selected placed reference. Never infer a page from the PDF picker. */
export function DetectWallsButton({ referenceId, disabled, plan, manual = false }: { referenceId?: string; disabled?: boolean; plan?: boolean; manual?: boolean }) {
  const { t } = useTranslation();
  const readOnly = useViewerStore(s => s.collabRoomId !== null && !s.canCollabEdit());
  if (!isSurfaceCommandAvailable({ id: 'model:detect-walls' })) return null;
  const blocked = disabled || readOnly;
  function open() {
    if (blocked) return;
    const state = useViewerStore.getState();
    if (state.workspaceMode !== 'model' && !state.enterModelWorkspace()) return;
    state.endCommand('switch'); state.setModelLayout('plan');
    closeEngineeringPane();
    openWallReview(referenceId ?? state.selectedAppearanceReferenceId ?? undefined, manual || Boolean(plan));
  }
  if (manual) return <Button type="button" size="sm" variant="outline" disabled={blocked} onClick={open}><Drawing className="mr-1 h-4 w-4" />{t('wallReview.sketch')}</Button>;
  if (plan) return <Button type="button" className="h-5 px-2 text-2xs" size="sm" variant="outline" disabled={blocked} onClick={open}>{t('wallReview.sketch')}</Button>;
  if (referenceId) return <Button type="button" className="my-1 w-full" size="sm" variant="outline" disabled={blocked} onClick={open}>{t('engineering.detectWalls')}</Button>;
  return <RibbonCommandLargeButton commandId="model:detect-walls" icon={Search} commandContext={{ contextAction: open }}
    aria-disabled={blocked || undefined} tooltip={readOnly ? t('mutationPermission.roleRequired') : undefined} />;
}

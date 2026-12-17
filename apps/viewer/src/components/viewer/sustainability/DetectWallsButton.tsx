/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { Suspense, useState } from 'react';
import { Search } from '@/icons';
import { useTranslation } from '@/i18n';
import { Button } from '@/components/ui/button';
import { Dialog, DialogTrigger } from '@/components/ui/dialog';
import { lazyChunk } from '@/lib/lazy-chunk';
import { useViewerStore } from '@/store';
import { isSurfaceCommandAvailable } from '../surface-command-features';
import { RibbonCommandLargeButton } from '../ribbon/command-button';

const WallReviewDialog = lazyChunk(() => import('./WallReviewDialog'));

/** Open on the selected placed reference. Never infer a page from the PDF picker. */
export function DetectWallsButton({ referenceId, disabled, plan }: { referenceId?: string; disabled?: boolean; plan?: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const readOnly = useViewerStore(s => s.collabRoomId !== null && !s.canCollabEdit());
  if (!isSurfaceCommandAvailable({ id: 'model:detect-walls' })) return null;
  const blocked = disabled || readOnly;
  function change(next: boolean) {
    if (next && blocked) return;
    if (next) {
      const state = useViewerStore.getState();
      if (state.appearanceReferences.size && state.workspaceMode !== 'model') state.enterModelWorkspace();
    }
    setOpen(next);
  }
  return <Dialog open={open} onOpenChange={change}>
    <DialogTrigger asChild>
      {plan
        ? <Button type="button" className="h-5 px-2 text-2xs" size="sm" variant="outline" disabled={blocked}>{t('wallReview.openEditor')}</Button>
        : referenceId
        ? <Button type="button" className="my-1 w-full" size="sm" variant="outline" disabled={blocked}>{t('engineering.detectWalls')}</Button>
        : <RibbonCommandLargeButton commandId="model:detect-walls" icon={Search} triggerOnly
          aria-disabled={blocked || undefined} tooltip={readOnly ? t('mutationPermission.roleRequired') : undefined} />}
    </DialogTrigger>
    {open && <Suspense fallback={null}><WallReviewDialog referenceId={referenceId} onClose={() => change(false)} /></Suspense>}
  </Dialog>;
}

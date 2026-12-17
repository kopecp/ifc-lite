/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { Suspense, useState } from 'react';
import { Document } from '@/icons';
import { Dialog, DialogTrigger } from '@/components/ui/dialog';
import { lazyChunk } from '@/lib/lazy-chunk';
import type { Loader } from '@/lib/working-project/project';
import { RibbonCommandLargeButton } from '../ribbon/command-button';

const ProjectDialog = lazyChunk(() => import('./ProjectDialog'));

export function WorkingProjectButton({ load }: { load?: Loader }) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <RibbonCommandLargeButton commandId="file:working-project" icon={Document} triggerOnly disabled={!load} />
    </DialogTrigger>
    {open && load && <Suspense fallback={null}><ProjectDialog load={load} onClose={() => setOpen(false)} /></Suspense>}
  </Dialog>;
}

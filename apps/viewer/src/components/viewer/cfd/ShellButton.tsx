/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { Suspense, useState } from 'react';
import { Spatial } from '@/icons';
import { Dialog, DialogTrigger } from '@/components/ui/dialog';
import { lazyChunk } from '@/lib/lazy-chunk';
import { RibbonCommandLargeButton } from '../ribbon/command-button';
const ShellDialog = lazyChunk(() => import('./ShellDialog'));

export function ShellButton() {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><RibbonCommandLargeButton commandId="cfd:shell" icon={Spatial} triggerOnly /></DialogTrigger>
    {open && <Suspense fallback={null}><ShellDialog onClose={() => setOpen(false)} /></Suspense>}
  </Dialog>;
}

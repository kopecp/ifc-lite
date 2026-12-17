/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { AddFile, OpenFile, Layer, FilePdf, EditElement, Drawing, Zones, Appearance } from '@/icons';
import { useTranslation } from '@/i18n';
import { RibbonGroup, RibbonGroupDivider, RibbonSmallStack } from '../primitives';
import { EngineeringCommandButton as Command } from './EngineeringCommandButton';
import { EngineeringExports } from './EngineeringExports';
import { EngineeringGuide } from './EngineeringGuide';
import { DetectWallsButton } from '../../sustainability/DetectWallsButton';
import { Suspense, useState } from 'react';
import { Dialog, DialogTrigger } from '@/components/ui/dialog';
import { lazyChunk } from '@/lib/lazy-chunk';
import { RibbonCommandLargeButton } from '../command-button';

const AnalyticalDialog = lazyChunk(() => import('../../sustainability/analytical/AnalyticalDialog'));

function AnalyticalButton() {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <RibbonCommandLargeButton commandId="sustainability:analytical" icon={Zones} triggerOnly />
    </DialogTrigger>
    {open && <Suspense fallback={null}><AnalyticalDialog onClose={() => setOpen(false)} /></Suspense>}
  </Dialog>;
}

/** Task-oriented shortcuts to the shared IFC model and its authoring tools. */
export function SustainabilityTab() {
  const { t } = useTranslation();
  return <>
    <RibbonGroup label={t('engineering.project')}>
      <RibbonSmallStack>
        <Command commandId="file:new-blank" icon={AddFile} />
        <Command commandId="file:open" icon={OpenFile} />
      </RibbonSmallStack>
      <RibbonSmallStack>
        <Command commandId="model:levels" icon={Layer} writesModel />
        <Command commandId="tool:grid" icon={Drawing} writesModel />
      </RibbonSmallStack>
      <Command commandId="model:pdf-reference" icon={FilePdf} large writesModel />
      <DetectWallsButton />
    </RibbonGroup>
    <RibbonGroupDivider />
    <RibbonGroup label={t('engineering.model')}>
      <RibbonSmallStack>
        <Command commandId="tool:wall" icon={EditElement} writesModel />
        <Command commandId="tool:slab" icon={Layer} writesModel />
      </RibbonSmallStack>
      <RibbonSmallStack>
        <Command commandId="tool:roof" icon={Layer} writesModel />
        <Command commandId="tool:opening" icon={Appearance} writesModel />
      </RibbonSmallStack>
      <RibbonSmallStack>
        <Command commandId="tool:room" icon={Zones} writesModel />
        <Command commandId="tool:space-envelope" icon={Zones} writesModel />
      </RibbonSmallStack>
    </RibbonGroup>
    <RibbonGroupDivider />
    <RibbonGroup label={t('engineering.energy')}>
      <AnalyticalButton />
      <RibbonSmallStack><EngineeringExports formats={['ifc', 'energy']} /></RibbonSmallStack>
      <RibbonSmallStack><EngineeringGuide kind="sustainability" /></RibbonSmallStack>
    </RibbonGroup>
  </>;
}

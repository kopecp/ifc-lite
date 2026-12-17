/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { AddFile, Spatial, Reposition, SaveFederationSetup } from '@/icons';
import { useTranslation } from '@/i18n';
import { RibbonGroup, RibbonGroupDivider, RibbonSmallStack } from '../primitives';
import { EngineeringCommandButton as Command } from './EngineeringCommandButton';
import { EngineeringExports } from './EngineeringExports';
import { EngineeringGuide } from './EngineeringGuide';
import { ShellButton } from '../../cfd/ShellButton';

/** External shells are previewed separately from original source exports. */
export function CfdTab() {
  const { t } = useTranslation();
  return <>
    <RibbonGroup label={t('engineering.cfd.models')}>
      <RibbonSmallStack>
        <Command commandId="file:add-model" icon={AddFile} />
        <Command commandId="panel:tree" icon={Spatial} />
      </RibbonSmallStack>
      <RibbonSmallStack>
        <Command commandId="model:reposition" icon={Reposition} />
        <Command commandId="file:save-federation-setup" icon={SaveFederationSetup} />
      </RibbonSmallStack>
    </RibbonGroup>
    <RibbonGroupDivider />
    <RibbonGroup label={t('engineering.cfd.shell')}><ShellButton /></RibbonGroup>
    <RibbonGroupDivider />
    <RibbonGroup label={t('engineering.cfd.export')}>
      <RibbonSmallStack><EngineeringExports formats={['ifc', 'glb']} /></RibbonSmallStack>
    </RibbonGroup>
    <RibbonGroupDivider />
    <RibbonGroup label={t('engineering.workflow')}>
      <RibbonSmallStack><EngineeringGuide kind="cfd" /></RibbonSmallStack>
      <p className="max-w-72 self-center px-2 text-xs text-muted-foreground">{t('engineering.cfd.status')}</p>
    </RibbonGroup>
  </>;
}

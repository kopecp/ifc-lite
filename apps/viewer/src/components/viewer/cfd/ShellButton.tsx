/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { Spatial } from '@/icons';
import { toggleEngineeringPane, useEngineeringPane } from '@/lib/sustainability/engineering-pane';
import { RibbonCommandLargeButton } from '../ribbon/command-button';

export function ShellButton() {
  const active = useEngineeringPane(s => s.pane?.kind === 'cfd');
  return <RibbonCommandLargeButton commandId="cfd:shell" icon={Spatial} aria-pressed={active}
    commandContext={{ contextAction: () => toggleEngineeringPane({ kind: 'cfd' }) }} />;
}

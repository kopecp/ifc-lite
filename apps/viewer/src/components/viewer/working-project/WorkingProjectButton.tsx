/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { Document } from '@/icons';
import { toggleEngineeringPane, useEngineeringPane } from '@/lib/sustainability/engineering-pane';
import type { Loader } from '@/lib/working-project/project';
import { RibbonCommandLargeButton } from '../ribbon/command-button';

export function WorkingProjectButton({ load }: { load?: Loader }) {
  const active = useEngineeringPane(s => s.pane?.kind === 'project');
  return <RibbonCommandLargeButton commandId="file:working-project" icon={Document} disabled={!load} aria-pressed={active}
    commandContext={{ contextAction: () => { if (load) toggleEngineeringPane({ kind: 'project', load }); } }} />;
}

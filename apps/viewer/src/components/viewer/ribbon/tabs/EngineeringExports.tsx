/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useTranslation } from '@/i18n';
import { useExportCommands } from '../../toolbar/useExportCommands';
import { RibbonContentSmallButton } from '../primitives';
import { RIBBON_EXPORT_ICONS } from './ribbon-export-icons';

/** Existing export dialogs and policies, including edited-IFC serialization. */
export function EngineeringExports({ formats }: { formats: readonly ('ifc' | 'energy' | 'glb')[] }) {
  const { t } = useTranslation();
  const { commands } = useExportCommands('ribbon');
  return commands.filter(row => formats.some(format => format === row.command.id)).map(({ command, disabled, disabledReasonKey }) => {
    if (command.kind !== 'dialog') return null;
    const trigger = <RibbonContentSmallButton icon={RIBBON_EXPORT_ICONS[command.id]}
      contentSource="export" contentId={command.id} contentLabel={t(command.labelKey)}
      aria-label={t(command.labelKey)} data-export-command={command.id}
      aria-disabled={disabled || undefined}
      tooltip={t(disabledReasonKey ?? command.tooltipKey)} />;
    if (disabled) return <span key={command.id}>{trigger}</span>;
    const Dialog = command.Dialog;
    return <Dialog key={command.id} surface="ribbon" trigger={trigger} />;
  });
}

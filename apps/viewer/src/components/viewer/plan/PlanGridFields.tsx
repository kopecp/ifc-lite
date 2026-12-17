/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useRef } from 'react';
import { useTranslation } from '@/i18n';
import { noteActiveField, useCommandRuntime, writeCommandField } from '@/lib/commands/modeling/runtime';
import { HudValueField, type HudValueFieldHandle } from '@/components/viewport-ui/hud';

/** Fixed controls remain reachable while the opposite corner follows the pointer. */
export function PlanGridFields() {
  const { t } = useTranslation();
  const { command, ctx, gesture } = useCommandRuntime();
  const handles = useRef<(HudValueFieldHandle | null)[]>([]);
  if (command?.id !== 'grid.place' || !ctx) return null;
  const fields = command.fields ?? [];
  return <section data-plan-grid-fields aria-label={t('grid.label')}
    className="absolute left-2 top-2 z-10 max-w-72 rounded-md border bg-background/95 p-2 shadow-sm">
    <div className="grid grid-cols-2 gap-2">
      {fields.map((field, index) => {
        const current = field.read(gesture, ctx), label = t(field.labelKey);
        return <div key={field.id} className="flex items-center justify-between gap-1" onFocus={() => noteActiveField(index)}>
          <span className="text-2xs text-muted-foreground">{label}</span>
          <HudValueField ref={handle => { handles.current[index] = handle; }} value={current ?? 0}
            aria-label={label} unit={t('modelingCommand.unit.m')} precision={3} step={0.1}
            accepts={value => value > 0 && Number.isFinite(value)}
            onChange={value => { if (value > 0 && Number.isFinite(value)) writeCommandField(index, value); }}
            onTab={shift => handles.current[(index + (shift ? fields.length - 1 : 1)) % fields.length]?.beginEdit()} />
        </div>;
      })}
    </div>
    <p className="mt-1 max-w-64 text-2xs text-muted-foreground">{t('planGrid.fixedHint')}</p>
  </section>;
}

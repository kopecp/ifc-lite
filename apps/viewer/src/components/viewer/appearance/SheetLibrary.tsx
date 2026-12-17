/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useMemo, useState } from 'react';
import { Eye, EyeOff, FileText, Layers, Lock, Plus, Trash2, Unlock } from 'lucide-react';
import { useTranslation } from '@/i18n';
import { useViewerStore } from '@/store';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { resolveSheetLevel, sheetName, type SheetLevel } from '@/lib/sustainability/sheet-levels';
import { openSheetEditor, showSheets } from '@/lib/sustainability/sheet-workspace';
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import { DetectWallsButton } from '../sustainability/DetectWallsButton';

export function SheetLibrary({ levels, active }: { levels: SheetLevel[]; active: SheetLevel }) {
  const { t } = useTranslation();
  const records = useViewerStore(s => s.appearanceReferences);
  const sources = useViewerStore(s => s.appearanceSources);
  const selected = useViewerStore(s => s.selectedAppearanceReferenceId);
  const [remove, setRemove] = useState<string | null>(null);
  const [error, setError] = useState('');
  const groups = useMemo(() => {
    const grouped = new Map<number | undefined, RegisteredAppearanceReference[]>(levels.map(item => [item.storeyId, []]));
    for (const record of records.values()) {
      if (!record.cornersIfcWorld.every(c => Math.abs(c[2] - record.cornersIfcWorld[0][2]) < 0.001)) continue;
      const key = resolveSheetLevel(record, levels)?.storeyId;
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key)?.push(record);
    }
    return [...grouped].sort(([a], [b]) => Number(b === active.storeyId) - Number(a === active.storeyId));
  }, [levels, active, records]);

  function change(action: () => void) {
    setRemove(null); setError('');
    try { action(); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }
  return <>
    <div className="shrink-0 space-y-2 border-b p-3">
      <Button type="button" className="w-full" size="sm" onClick={() => showSheets('add')}><Plus />{t('sheetEditor.add')}</Button>
      <p className="text-xs leading-relaxed text-muted-foreground">{t('sheetEditor.choose')}</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
      {groups.map(([key, entries]) => {
        const level = levels.find(item => item.storeyId === key);
        const here = level === active;
        return <section key={key ?? 'other'} className="overflow-hidden rounded-md border">
          <div className={here ? 'flex items-center bg-primary/10 text-primary' : 'flex items-center bg-muted/40'}>
          <button type="button" disabled={!level} aria-current={here || undefined}
            className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left text-xs font-medium hover:bg-muted"
            onClick={() => { if (level && !here) useViewerStore.getState().setSessionStorey(level.storeyId); }}>
            <Layers className="size-4 shrink-0" />
            <span className="flex-1 truncate">{level?.label ?? t('sheetEditor.unassigned')}</span>
            {here && <span className="text-2xs">{t('sheetEditor.current')}</span>}
          </button>
          {level && <IconButton type="button" size="icon-sm" label={t('sheetEditor.addHere', { level: level.label })}
            onClick={() => {
              if (!here) useViewerStore.getState().setSessionStorey(level.storeyId);
              showSheets('add');
            }}><Plus /></IconButton>}
          </div>
          {!entries.length && <div className="px-3 py-2 text-2xs text-muted-foreground">{t('sheetEditor.empty')}</div>}
          {entries.map(item => {
            const source = sources.find(entry => entry.id === item.sourceId);
            const name = sheetName(item, source?.name ?? t('sheetEditor.source'));
            const state = useViewerStore.getState;
            const canEdit = !!item.calibration && !item.locked;
            return <div key={item.id} className="border-t px-2 py-1.5">
              <div className="flex items-center gap-1">
                <button type="button" disabled={!canEdit} title={name} onClick={() => change(() => openSheetEditor(item.id))}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-sm p-1 text-left text-xs hover:bg-accent disabled:opacity-70">
                  <FileText className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                </button>
                <IconButton type="button" size="icon-xs" label={item.visible ? t('sheetEditor.hide') : t('sheetEditor.show')} disabled={item.locked}
                  onClick={() => change(() => state().updateAppearanceReference(item.id, { visible: !item.visible }))}>
                  {item.visible ? <Eye /> : <EyeOff />}
                </IconButton>
                <IconButton type="button" size="icon-xs" label={item.locked ? t('sheetEditor.unlock') : t('sheetEditor.lock')}
                  onClick={() => change(() => state().updateAppearanceReference(item.id, { locked: !item.locked }))}>
                  {item.locked ? <Lock /> : <Unlock />}
                </IconButton>
                <IconButton type="button" size="icon-xs" label={t('sheetEditor.delete')} disabled={item.locked}
                  onClick={() => setRemove(item.id)}><Trash2 /></IconButton>
              </div>
              {!canEdit && <p className="p-1 text-2xs text-muted-foreground">{item.locked ? t('sheetEditor.locked') : t('sheetEditor.unavailable')}</p>}
              {remove === item.id && <div className="flex items-center justify-between gap-1 py-1 text-2xs">
                {t('sheetEditor.confirm')}
                <Button type="button" variant="ghost" size="sm" onClick={() => setRemove(null)}>{t('common.cancel')}</Button>
                <Button type="button" size="sm" variant="destructive" onClick={() => change(() => state().removeAppearanceReference(item.id))}>{t('common.remove')}</Button>
              </div>}
              {here && item.visible && item.id === selected && <DetectWallsButton referenceId={item.id} />}
            </div>;
          })}
        </section>;
      })}
    </div>
  </>;
}

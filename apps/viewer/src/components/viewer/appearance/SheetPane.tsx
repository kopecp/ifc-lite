/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useLayoutEffect, useMemo, useState } from 'react';
import { Check, FilePlus2, FileText, Layers, X } from 'lucide-react';
import { useViewerStore } from '@/store';
import { registerEnglish, useTranslation } from '@/i18n';
import { sheetsEn } from '@/i18n/catalogues/sheets.en';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Spinner } from '@/components/ui/spinner';
import { mutationDenial } from '@/store/mutation-permission';
import { closeEngineeringPane } from '@/lib/sustainability/engineering-pane';
import { ChangedDrawingDraft, exportDraft } from '@/lib/sustainability/review-drafts';
import { showSheets } from '@/lib/sustainability/sheet-workspace';
import { resolveSheetLevel, sheetLevels, sheetName, type SheetLevel } from '@/lib/sustainability/sheet-levels';
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import { AppearanceSourceFields, appearanceSelectClass } from './AppearanceSourceFields';
import { AppearanceCalibrationFields } from './AppearanceCalibrationFields';
import { AppearancePdfFields, AppearancePdfPassword } from './AppearancePdfFields';
import { resolveLocalizedMessage } from './localized-message';
import { SheetLibrary } from './SheetLibrary';
import { SheetMeasure, SheetTransformFields } from './SheetControls';
import { useSheetRegistration } from './useSheetRegistration';

registerEnglish(sheetsEn);

function useLevels() {
  const model = useViewerStore(s => s.session?.modelId);
  const models = useViewerStore(s => s.models);
  const placement = useViewerStore(s => s.modelPlacement);
  const revision = useViewerStore(s => s.mutationVersion);
  return useMemo(() => {
    // All three can move a floor without changing the authoring model ID.
    void models; void placement; void revision;
    return sheetLevels(useViewerStore.getState(), model);
  }, [models, model, placement, revision]);
}

export default function SheetPane({ mode, editId }: { mode: 'add' | 'browse' | 'edit'; editId?: string }) {
  const { t } = useTranslation();
  const levels = useLevels();
  const currentId = useViewerStore(s => s.session?.storeyId);
  const [original] = useState(() => editId ? useViewerStore.getState().appearanceReferences.get(editId) : undefined);
  const saved = original && resolveSheetLevel(original, levels);
  const active = levels.find(item => item.storeyId === currentId);
  const [target, setTarget] = useState<number | undefined>(saved?.storeyId);
  const level = mode === 'edit' ? levels.find(item => item.storeyId === target) : active;
  const room = useViewerStore(s => s.collabRoomId);
  const denial = useViewerStore(s => s.session && mutationDenial(s, s.session.modelId));
  const locked = !!room || !!denial;
  const [busy, setBusy] = useState(false);
  const title = mode === 'edit' ? t('sheetEditor.edit') : mode === 'add' ? t('sheetEditor.add') : t('sheetEditor.title');

  // The main Plan level picker navigates, it never reassigns a placed sheet.
  useLayoutEffect(() => {
    if (original && target !== undefined && target !== currentId) showSheets('browse');
  }, [original, target, currentId]);
  function cancel(close = false) {
    if (original && saved && currentId !== saved.storeyId) useViewerStore.getState().setSessionStorey(saved.storeyId);
    if (close) closeEngineeringPane(); else showSheets('browse');
  }
  return <aside data-sheet-pane aria-label={title} className="flex h-full w-[336px] max-w-[48%] shrink-0 flex-col overflow-hidden border-l bg-background text-foreground">
    <header className="shrink-0 space-y-3 border-b p-3">
      <div className="flex items-center gap-2">
        {mode === 'add' ? <FilePlus2 className="size-4" /> : <FileText className="size-4" />}
        <h2 className="flex-1 text-sm font-semibold">{title}</h2>
        <IconButton type="button" size="icon-xs" label={t('common.close')} disabled={busy} onClick={() => cancel(true)}><X /></IconButton>
      </div>
      <label className="block space-y-1.5 text-xs">
        <span className="flex items-center gap-1.5 font-medium"><Layers className="size-3.5" />{t('sheetEditor.level')}</span>
        <select className={appearanceSelectClass} aria-label={t('sheetEditor.level')} value={level?.storeyId ?? ''}
          disabled={busy || locked} onChange={event => {
            const id = Number(event.currentTarget.value);
            setTarget(id);
            useViewerStore.getState().setSessionStorey(id);
          }}>
          {!level && <option value="" disabled>{t('sheetEditor.unassigned')}</option>}
          {levels.map(item => <option key={item.storeyId} value={item.storeyId}>{item.label}</option>)}
        </select>
      </label>
      {original && level && saved !== level && <p className="text-xs text-primary">{t('sheetEditor.toLevel', { level: level.label })}</p>}
    </header>
    {locked || !level || (mode === 'edit' && !original)
      ? <p role="alert" className="p-3 text-xs">{room ? t('appearance.reference.leaveRoom') : denial || (!level ? t('sheetEditor.assign') : t('appearance.reference.drawingRemoved'))}</p>
      : mode === 'browse' ? <SheetLibrary levels={levels} active={level} />
      : <SheetForm level={level} original={original} cancel={cancel} setBusy={setBusy} />}
  </aside>;
}

function SheetForm({ level, original, cancel, setBusy }: {
  level: SheetLevel; original?: RegisteredAppearanceReference; cancel(): void; setBusy(value: boolean): void;
}) {
  const { t } = useTranslation();
  const form = useSheetRegistration(level, original);
  const { props, applying, blocked, pick, error, onInvalid } = form;
  const busy = applying || !!props.sourceBusy || props.status === 'preparing';
  useLayoutEffect(() => { setBusy(applying); }, [applying, setBusy]);
  const source = props.sources.find(item => item.id === original?.sourceId);
  const name = original && sheetName(original, source?.name ?? t('sheetEditor.source'));
  const { preview } = form;
  const draftWarning = useMemo(() => {
    if (!original || !preview || preview === original) return false;
    try { exportDraft(preview); return false; }
    catch (failure) {
      if (failure instanceof ChangedDrawingDraft) return true;
      console.warn('[Level drawings] Could not check the wall draft', failure);
      return false;
    }
  }, [original, preview]);
  const calibration = props.calibration;
  const pdf = props.pdf;
  const status = resolveLocalizedMessage(error, t) ?? (busy ? resolveLocalizedMessage(props.statusMessage, t)
    : !props.sourceId ? t('sheetEditor.start') : !calibration?.value ? t('sheetEditor.first') : t('sheetEditor.preview'));
  return <>
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
      {original ? <>
        <div className="space-y-2">
          <h3 className="truncate text-xs font-medium" title={name}>{name}</h3>
          {!original.visible && <p className="text-xs text-muted-foreground">{t('sheetEditor.hidden')}</p>}
          <p className="text-xs leading-relaxed text-muted-foreground">{t('sheetEditor.move')}</p>
        </div>
        <SheetTransformFields form={form} original={original} />
        {calibration && <SheetMeasure form={form} />}
      </> : <>
        <AppearanceSourceFields {...props} sources={props.sources.filter(item => !item.id.startsWith('appearance-draft:'))}
          onRemoveSource={undefined} disabled={applying || !!pick} sourceHelp="" />
        {props.pdfPassword && <AppearancePdfPassword key={props.pdfPassword.documentName} prompt={props.pdfPassword} disabled={applying} />}
        {pdf && <AppearancePdfFields key={'page:' + pdf.documentId + ':' + pdf.pageNumber + ':' + pdf.rotation} pdf={pdf}
          advancedLabel={t('sheetEditor.pageOptions')} disabled={applying || !!pick} onInvalid={onInvalid} />}
        {calibration && <SheetMeasure form={form} />}
        {!pick && calibration && !form.measuredOnPlan && <AppearanceCalibrationFields key={'measurement:' + calibration.sourceKey} description={t('sheetEditor.original')}
          {...calibration} disabled={blocked} onInvalid={onInvalid} />}
      </>}
    </div>
    <footer className="shrink-0 space-y-2 border-t p-3">
      {draftWarning && <p role="alert" className="text-xs text-destructive">{t('sheetEditor.draftWarning')}</p>}
      <div className={error ? 'text-xs text-destructive' : 'text-xs leading-relaxed text-muted-foreground'} role={error ? 'alert' : 'status'}>
        {busy && <Spinner size="xs" className="mr-2 inline-block" />}{status}
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" disabled={applying} onClick={() => cancel()}>{t('common.cancel')}</Button>
        <Button type="button" size="sm" className="flex-1" disabled={!form.canSave} onClick={props.onApply}>
          <Check />{original ? t('sheetEditor.saved') : t('appearance.panelView.placeReference')}
        </Button>
      </div>
    </footer>
  </>;
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useEffect, useState, type FormEvent } from 'react';
import { registerEnglish, useTranslation } from '@/i18n';
import { wallReviewEn } from '@/i18n/catalogues/wall-review.en';
import { useViewerStore } from '@/store';
import type { PlanReviewSurface } from '../plan/plan-review-surface';
import { Button } from '@/components/ui/button';
import { analyseReference, prepareReference, defaults, type DetectionSettings, type PlanAnalysis } from '@/lib/sustainability/analyse-reference';
import { centimetres } from '@/lib/sustainability/review-geometry';
import { clearDraft, exportDraft } from '@/lib/sustainability/review-drafts';
import { WallReview } from './WallReview';

registerEnglish(wallReviewEn);

function Settings({ onRun }: { onRun: (settings: DetectionSettings) => void }) {
  const { t } = useTranslation();
  const [invalid, setInvalid] = useState(false);
  function rerun(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const minLength = Number(data.get('minLength')) / 100;
    const minThickness = Number(data.get('minThickness')) / 100;
    const maxThickness = Number(data.get('maxThickness')) / 100;
    const threshold = Number(data.get('threshold'));
    if (minThickness > maxThickness) { setInvalid(true); return; }
    setInvalid(false);
    const rawDevice = data.get('device');
    const device = rawDevice === 'cpu' || rawDevice === 'gpu' ? rawDevice : 'auto';
    onRun({ minLength, minThickness, maxThickness, threshold, ai: data.get('ai') === 'on', device });
  }
  const fields = [
    ['minLength', 'wallReview.minLength', centimetres(defaults.minLength), 10, 100000],
    ['minThickness', 'wallReview.minWidth', centimetres(defaults.minThickness), 1, 2000],
    ['maxThickness', 'wallReview.maxWidth', centimetres(defaults.maxThickness), 1, 2000],
    ['threshold', 'wallReview.threshold', defaults.threshold, 1, 254],
  ] as const;
  return <details>
    <summary className="cursor-pointer font-medium">{t('wallReview.settings')}</summary>
    <form className="mt-2 flex flex-wrap items-end gap-3" onSubmit={rerun}>
      {fields.map(([name, key, initial, min, max]) => <label key={name}>
        {t(key)}
        <input type="number" className="block h-8 w-24 rounded border bg-background px-2" required
          name={name} defaultValue={initial} min={min} max={max} step={1} />
      </label>)}
      <Button type="submit" size="sm" variant="outline">{t('wallReview.analyse')}</Button>
      <label className="flex items-center gap-2"><input type="checkbox" name="ai" defaultChecked={defaults.ai} />{t('wallReview.ai')}</label>
      <label>{t('wallReview.device')}<select name="device" defaultValue="auto" className="ml-2 h-8 rounded border bg-background px-2">
        <option value="auto">{t('wallReview.deviceAuto')}</option>
        <option value="gpu">{t('wallReview.deviceGpu')}</option><option value="cpu">{t('wallReview.deviceCpu')}</option>
      </select></label>
    </form>
    <p className="mt-1 text-muted-foreground">{t('wallReview.rerun')}</p>
    {invalid && <p role="alert" className="text-destructive">{t('wallReview.invalid')}</p>}
  </details>;
}

function Run({ id, settings, onClose, rerun, onResume, surface, manual }: { id: string; settings: DetectionSettings; onClose: () => void; rerun: boolean; onResume: () => void; surface: PlanReviewSurface; manual: boolean }) {
  const { t } = useTranslation();
  const [analysis, setAnalysis] = useState<PlanAnalysis>();
  const [error, setError] = useState<string>();
  const [hasDraft] = useState(() => {
    const reference = useViewerStore.getState().appearanceReferences.get(id);
    try { return Boolean(reference && exportDraft(reference)); }
    catch (failure) { console.warn('[Wall review] Unable to inspect saved draft', failure); return false; }
  });
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (manual && !rerun ? prepareReference(id, signal) : analyseReference(id, settings, signal, rerun)).then(result => {
      if (!signal.aborted) {
        if (rerun) clearDraft(result.target.reference);
        setAnalysis(result);
      }
    }).catch((failure: unknown) => {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    });
    return () => controller.abort();
  }, [id, settings, rerun, manual]);
  if (error) return <div><p role="alert" className="text-destructive">{error}</p>
    {rerun && hasDraft && <Button variant="outline" onClick={onResume}>{t('wallReview.resume')}</Button>}</div>;
  if (!analysis) return <output>{t('wallReview.busy')}</output>;
  return <WallReview analysis={analysis} onClose={onClose} surface={surface} manual={manual && !rerun} />;
}

export default function WallReviewPanel({ referenceId, onClose, surface, manual = false }: { referenceId?: string; onClose: () => void; surface: PlanReviewSurface; manual?: boolean }) {
  const { t } = useTranslation();
  const references = useViewerStore(s => s.appearanceReferences);
  const sources = useViewerStore(s => s.appearanceSources);
  const [source, setSource] = useState(() => referenceId ?? useViewerStore.getState().selectedAppearanceReferenceId
    ?? (references.size === 1 ? [...references.keys()][0] : ''));
  const [run, setRun] = useState({ settings: defaults, generation: 0, rerun: false });
  // Keep the child inputs' keyboard events out of the parent Plan shortcut handler.
  // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
  return <section data-wall-review aria-label={t('wallReview.title')}
    className="h-full w-80 shrink-0 space-y-3 overflow-y-auto border-l bg-background p-3 text-xs"
    onKeyDown={event => event.stopPropagation()}>
    <header className="flex items-center justify-between gap-2">
      <strong>{t('wallReview.title')}</strong>
      <Button size="sm" variant="ghost" onClick={onClose}>{t('wallReview.closeDraft')}</Button>
    </header>
    <details><summary className="cursor-pointer text-muted-foreground">{t('wallReview.about')}</summary><p>{t('wallReview.help')}</p></details>
    {references.size === 0 ? <p>{t('wallReview.empty')}</p> : <>
      <label className="flex min-w-0 items-center gap-3">
        {t('wallReview.source')}
        <select className="h-8 min-w-0 max-w-full rounded border bg-background px-2" value={source}
          onChange={event => {
            setSource(event.target.value);
            setRun(previous => ({ settings: defaults, generation: previous.generation + 1, rerun: false }));
          }}>
          <option value="">{t('wallReview.choose')}</option>
          {[...references.values()].map((item, index) => {
            const name = sources.find(s => s.id === item.sourceId)?.name ?? t('appearance.referenceLibrary.defaultDrawingName', { n: index + 1 });
            const page = item.pdf?.recipe.page.pageNumber;
            const title = page ? name.replace(/ · page \d+$/, '') : name;
            return <option key={item.id} value={item.id}>{index + 1} · {title}
              {page && ' · ' + t('drawingUnderlay.reference.pageIdentity', { page })}</option>;
          })}
        </select>
      </label>
      <Settings onRun={settings => {
        setRun(previous => ({ settings, generation: previous.generation + 1, rerun: true }));
      }} />
      {source && <Run key={source + ':' + run.generation} id={source} settings={run.settings} onClose={onClose} rerun={run.rerun} surface={surface} manual={manual}
        onResume={() => setRun(previous => ({ ...previous, generation: previous.generation + 1, rerun: false }))} />}
    </>}
  </section>;
}

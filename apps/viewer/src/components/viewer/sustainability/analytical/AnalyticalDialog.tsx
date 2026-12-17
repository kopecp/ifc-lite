/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useCallback, useRef, useState, type FormEvent } from 'react';
import { registerEnglish, useTranslation } from '@/i18n';
import { analyticalEn } from '@/i18n/catalogues/analytical.en';
import { useViewerStore } from '@/store';
import { Button } from '@/components/ui/button';
import { DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { modelStoreys } from '@/lib/commands/modeling/workspace-storeys';
import { buildAnalyticalModel, type AnalyticalModel } from '@/lib/sustainability/analytical-model';
import { collectAnalyticalInput, hasIfcSpaces, type AnalyticalOptions, type AnalyticalInput } from '@/lib/sustainability/analytical-source';
import { Preview } from './Preview';

registerEnglish(analyticalEn);
const field = 'h-8 w-full rounded border bg-background px-2';
interface Review { input: AnalyticalInput; model: AnalyticalModel }

function LevelSelection({ modelId, selected, change }: {
  modelId: string; selected: readonly number[] | null; change: (ids: readonly number[] | null) => void;
}) {
  const { t } = useTranslation();
  const levels = modelStoreys(useViewerStore.getState(), modelId);
  if (!levels.length) return <output>{t('analytical.noLevel')}</output>;
  const all = levels.map(floor => floor.expressId);
  return <fieldset className="space-y-1">
    <legend className="font-medium">{t('analytical.levels')}</legend>
    <div className="max-h-44 overflow-y-auto rounded border p-2">
      <label className="flex items-center gap-2 pb-1 font-medium">
        <input type="checkbox" checked={!selected} onChange={event => change(event.target.checked ? null : [])} />
        {t('analytical.all')}
      </label>
      {levels.map(floor => <label key={floor.expressId} className="flex items-center gap-2 py-1">
        <input type="checkbox" checked={!selected || selected.includes(floor.expressId)} onChange={event => {
          const ids = selected ?? all;
          const next = event.target.checked ? [...ids, floor.expressId] : ids.filter(id => id !== floor.expressId);
          change(next.length === all.length ? null : next);
        }} />
        <span className="flex-1 truncate">{floor.name}</span>
        <span className="tabular-nums text-muted-foreground">{t('analytical.metres', { n: floor.elevation.toFixed(2) })}</span>
      </label>)}
    </div>
  </fieldset>;
}

function initialOptions(modelId: string): AnalyticalOptions {
  return { modelId, method: hasIfcSpaces(useViewerStore.getState(), modelId) ? 'spaces' : 'walls',
    storeyIds: null, defaultHeight: 3, tolerance: .15 };
}

export default function AnalyticalDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const models = useViewerStore(s => s.models);
  const active = useViewerStore(s => s.session?.modelId);
  const available = [...models.values()].filter(model => !!model.ifcDataStore && (!model.loadState || model.loadState === 'complete'));
  const [chosen, setOptions] = useState<AnalyticalOptions>();
  const options = chosen && available.some(model => model.id === chosen.modelId) ? chosen
    : initialOptions(available.find(model => model.id === active)?.id ?? available[0]?.id ?? '');
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const running = useRef<AbortController | null>(null);
  const lifetime = useCallback((element: HTMLDivElement | null) => {
    if (element) return () => running.current?.abort();
  }, []);
  const walls = options.method === 'walls';
  const levels = models.get(options.modelId)?.ifcDataStore ? modelStoreys(useViewerStore.getState(), options.modelId) : [];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current) return;
    const data = new FormData(event.currentTarget);
    const settings = walls ? { ...options, tolerance: Number(data.get('gap')) / 100, defaultHeight: Number(data.get('height')) } : options;
    setOptions(settings);
    setError(undefined);
    setBusy(true);
    const controller = new AbortController();
    running.current = controller;
    const { signal } = controller;
    try {
      const input = await collectAnalyticalInput(settings, signal);
      const model = await buildAnalyticalModel(input.source, signal);
      signal.throwIfAborted();
      if (!input.current(useViewerStore.getState())) throw new Error(t('analytical.stale'));
      if (!model.zones.length || !model.surfaces.length) throw new Error(t('analytical.noZones'));
      setReview({ input, model });
    } catch (failure) {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (running.current === controller) {
        running.current = null;
        if (!signal.aborted) setBusy(false);
      }
    }
  }

  return <DialogContent className={review
    ? 'flex h-[92dvh] w-[96vw] max-w-none flex-col gap-3 p-4 text-xs'
    : 'w-[96vw] max-w-lg p-5 text-xs'}
    onPointerDownOutside={event => event.preventDefault()}>
    <div ref={lifetime}>
      <DialogHeader className="pr-8">
        <DialogTitle>{t('analytical.title')}</DialogTitle>
        <DialogDescription>{t('analytical.help')}</DialogDescription>
      </DialogHeader>
    </div>
    {review ? <Preview input={review.input} model={review.model} onClose={onClose} onBack={() => setReview(undefined)} />
      : !available.length ? <p>{t(models.size ? 'analytical.notReady' : 'analytical.noModel')}</p>
      : <form onSubmit={submit} className="space-y-4">
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          <label className="block space-y-1">
            <span className="font-medium">{t('analytical.model')}</span>
            <select className={field} value={options.modelId} onChange={event => {
              setOptions(initialOptions(event.target.value)); setError(undefined);
            }}>
              {available.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
            </select>
          </label>
          <fieldset className="space-y-2">
            <legend className="font-medium">{t('analytical.mode')}</legend>
            <div className="flex flex-wrap gap-4">
              {(['spaces', 'meshes', 'walls'] as const).map(method => <label className="flex items-center gap-2" key={method}>
                <input type="radio" name="method" checked={options.method === method}
                  onChange={() => { setOptions({ ...options, method }); setError(undefined); }} />
                {t(method === 'spaces' ? 'analytical.spaces' : method === 'meshes' ? 'analytical.meshMode' : 'analytical.walls')}
              </label>)}
            </div>
            <p className="text-muted-foreground">{t(walls ? 'analytical.wallsHelp'
              : options.method === 'meshes' ? 'analytical.meshHelp' : 'analytical.spacesHelp')}</p>
          </fieldset>
          {walls && <>
            <LevelSelection modelId={options.modelId} selected={options.storeyIds}
              change={storeyIds => setOptions({ ...options, storeyIds })} />
            <div className="grid grid-cols-2 gap-3">
              <label>{t('analytical.tolerance')}
                <input key={options.modelId + '-gap'} className={field} type="number" name="gap" required
                  min={0} step={1} max={100} defaultValue={Math.round(options.tolerance * 100)} />
              </label>
              <label>{t('analytical.fallback')}
                <input key={options.modelId + '-height'} className={field} type="number" name="height" required
                  min={.1} step={.01} max={1000} defaultValue={options.defaultHeight} />
              </label>
            </div>
          </>}
        </fieldset>
        {error && <p role="alert" className="max-h-36 overflow-auto break-words text-destructive">{error}</p>}
        <p className="text-muted-foreground">{t('analytical.usingService')}</p>
        <div className="flex items-center justify-between gap-2 border-t pt-3">
          {busy ? <output>{t('analytical.busy')}</output> : <Button type="submit" size="sm"
            disabled={!models.has(options.modelId) || (walls && (!levels.length || options.storeyIds?.length === 0))}>
            {t('analytical.build')}
          </Button>}
          <Button type="button" size="sm" variant="outline" onClick={() => {
            if (!busy) { onClose(); return; }
            running.current?.abort(); running.current = null; setBusy(false);
          }}>{t('analytical.cancel')}</Button>
        </div>
      </form>}
  </DialogContent>;
}

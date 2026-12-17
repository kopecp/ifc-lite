/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useCallback, useRef, useState, type FormEvent } from 'react';
import { registerEnglish, useTranslation } from '@/i18n';
import { cfdEn } from '@/i18n/catalogues/cfd.en';
import { useViewerStore } from '@/store';
import { DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { collectCfdInput, type CfdInput } from '@/lib/cfd/source';
import { buildCfdShell } from '@/lib/cfd/build';
import type { CfdOptions, CfdResult } from '@/lib/cfd/types';
import { ShellPreview } from './ShellPreview';

registerEnglish(cfdEn);
const field = 'h-8 w-full rounded border bg-background px-2';

export default function ShellDialog({ onClose }: { onClose(): void }) {
  const { t } = useTranslation();
  const models = useViewerStore(s => s.models);
  const available = [...models.values()].filter(model => !!model.geometryResult);
  const [options, setOptions] = useState<CfdOptions>(() => ({ modelIds: available.filter(model => model.visible).map(model => model.id),
    visibleOnly: true, cellSize: .5, closingRadius: 0 }));
  const [review, setReview] = useState<{ input: CfdInput; result: CfdResult }>();
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const running = useRef<AbortController | null>(null);
  const lifetime = useCallback((element: HTMLDivElement | null) => {
    if (element) return () => running.current?.abort();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true); setError(undefined);
    try {
      const input = await collectCfdInput(options, controller.signal);
      const result = await buildCfdShell(input.source, controller.signal);
      controller.signal.throwIfAborted();
      if (!input.current(useViewerStore.getState())) throw new Error(t('cfd.stale'));
      setReview({ input, result });
    } catch (failure) {
      if (!controller.signal.aborted) {
        console.error('[CFD] Shell generation failed', failure);
        setError(failure instanceof Error ? failure.message : String(failure));
      }
    } finally { running.current = null; setBusy(false); }
  }
  return <DialogContent ref={lifetime} className="flex h-[min(90vh,850px)] max-w-6xl flex-col overflow-hidden">
    <DialogHeader>
      <DialogTitle>{t('cfd.title')}</DialogTitle>
      <DialogDescription>{t('cfd.description')}</DialogDescription>
    </DialogHeader>
    {review ? <ShellPreview input={review.input} result={review.result} onBack={() => setReview(undefined)} />
      : <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto">
        <fieldset disabled={busy} className="space-y-2">
          <legend className="font-medium">{t('cfd.models')}</legend>
          <div className="max-h-52 overflow-auto rounded border p-3">
            {!available.length && <p className="text-sm">{t('cfd.chooseModels')}</p>}
            {available.map(model => <label key={model.id} className="flex items-center gap-2 py-1 text-sm">
              <input type="checkbox" checked={options.modelIds.includes(model.id)} onChange={event => setOptions(previous => ({ ...previous,
                modelIds: event.target.checked ? [...previous.modelIds, model.id] : previous.modelIds.filter(id => id !== model.id) }))} />
              <span className="truncate">{model.name}</span>
            </label>)}
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={options.visibleOnly}
            onChange={event => setOptions({ ...options, visibleOnly: event.target.checked })} />{t('cfd.visibleOnly')}</label>
        </fieldset>
        <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-2 text-sm">
            <span className="block font-medium">{t('cfd.cellSize')}</span>
            <input aria-label={t('cfd.cellSize')} type="number" className={field} min="0.02" max="100" step="0.01" required
              value={options.cellSize} onChange={event => setOptions({ ...options, cellSize: Number(event.target.value) })} />
            <input aria-label={t('cfd.cellSize')} type="range" className="w-full" min="0.1" max="2" step="0.1"
              value={Math.min(2, Math.max(.1, options.cellSize))} onChange={event => setOptions({ ...options, cellSize: Number(event.target.value) })} />
            <span className="block text-muted-foreground">{t('cfd.cellHint')}</span>
          </label>
          <label className="space-y-2 text-sm">
            <span className="block font-medium">{t('cfd.closing')}</span>
            <input aria-label={t('cfd.closing')} type="number" className={field} min="0" max={options.cellSize * 8} step="0.01" required
              value={options.closingRadius} onChange={event => setOptions({ ...options, closingRadius: Number(event.target.value) })} />
            <span className="block text-muted-foreground">{t('cfd.closingHint')}</span>
          </label>
        </fieldset>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {busy && <output className="text-sm">{t('cfd.generating')}</output>}
        <div className="mt-auto flex justify-end gap-2 border-t pt-3">
          <Button type="button" variant="outline" onClick={busy ? () => running.current?.abort() : onClose}>{t(busy ? 'cfd.cancel' : 'cfd.close')}</Button>
          <Button type="submit" disabled={busy || !options.modelIds.length}>{t('cfd.generate')}</Button>
        </div>
      </form>}
  </DialogContent>;
}

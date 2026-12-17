/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { useTranslation } from '@/i18n';
import type { WallLayer } from '@/lib/sustainability/review-geometry';

export function WallLayers({ layers, thickness, onApply }: { layers?: readonly WallLayer[]; thickness: number; onApply: (layers?: readonly WallLayer[]) => void }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState(() => (layers ?? [{ name: t('wallReview.layerNumber', { n: 1 }), thickness }]).map(layer => ({
    id: crypto.randomUUID(), name: layer.name, width: String(Math.round(layer.thickness * 10000) / 100), lambda: layer.conductivity === undefined ? '' : String(layer.conductivity),
  })));
  const [error, setError] = useState('');
  const update = (id: string, patch: Partial<typeof rows[number]>) => setRows(previous => previous.map(row => row.id === id ? { ...row, ...patch } : row));
  const total = rows.reduce((sum, row) => sum + Number(row.width), 0);
  function apply(event: FormEvent) {
    event.preventDefault();
    const next = rows.map(row => ({ name: row.name.trim(), thickness: Number(row.width) / 100,
      ...(row.lambda === '' ? {} : { conductivity: Number(row.lambda) }) }));
    if (!next.length || next.some(layer => !layer.name || layer.name.length > 200 || !Number.isFinite(layer.thickness) || layer.thickness < 0.001
      || (layer.conductivity !== undefined && (!Number.isFinite(layer.conductivity) || layer.conductivity < 0.001 || layer.conductivity > 1000)))
      || !Number.isFinite(total) || total < 1 || total > 2000) { setError(t('wallReview.invalidLayers')); return; }
    setError(''); onApply(next);
  }
  return <details className="rounded border p-2" open={Boolean(layers)}>
    <summary className="cursor-pointer font-medium">{t('wallReview.layers')}</summary>
    <form className="mt-2 space-y-2" onSubmit={apply}>
      <p className="text-muted-foreground">{t('wallReview.layersHint')}</p>
      {rows.map((row, i) => <fieldset key={row.id} className="grid grid-cols-[1fr_4.5rem_4.5rem_auto] gap-1">
        <legend className="sr-only">{t('wallReview.layerNumber', { n: i + 1 })}</legend>
        <input aria-label={t('wallReview.layerName', { n: i + 1 })} className="min-w-0 rounded border bg-background px-1" required maxLength={200}
          value={row.name} onChange={event => update(row.id, { name: event.target.value })} />
        <input aria-label={t('wallReview.layerWidth', { n: i + 1 })} className="min-w-0 rounded border bg-background px-1" type="number" min={0.1} max={2000} step="any" required
          value={row.width} onChange={event => update(row.id, { width: event.target.value })} />
        <input aria-label={t('wallReview.layerLambda', { n: i + 1 })} title={t('wallReview.lambdaUnit')} placeholder={t('wallReview.lambdaSymbol')}
          className="min-w-0 rounded border bg-background px-1" type="number" min={0.001} max={1000} step="any"
          value={row.lambda} onChange={event => update(row.id, { lambda: event.target.value })} />
        <button type="button" className="px-1" disabled={rows.length === 1} aria-label={t('wallReview.removeLayer', { n: i + 1 })}
          onClick={() => setRows(previous => previous.filter(item => item.id !== row.id))}>×</button>
      </fieldset>)}
      <output>{t('wallReview.layerTotal', { n: Number.isFinite(total) ? total.toFixed(1) : '—' })}</output>
      <div className="flex flex-wrap gap-1">
        <Button size="sm" variant="outline" type="button" disabled={rows.length >= 20} onClick={() => setRows(previous => [...previous,
          { id: crypto.randomUUID(), name: 'Layer ' + (previous.length + 1), width: '5', lambda: '' }])}>{t('wallReview.addLayer')}</Button>
        <Button size="sm" type="submit">{t('wallReview.applyLayers')}</Button>
        {layers && <Button size="sm" type="button" variant="ghost" onClick={() => onApply(undefined)}>{t('wallReview.single')}</Button>}
      </div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </form>
  </details>;
}

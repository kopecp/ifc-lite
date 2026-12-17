/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { useTranslation } from '@/i18n';
import type { PlanAnalysis } from '@/lib/sustainability/analyse-reference';
import { commitWalls } from '@/lib/sustainability/commit-walls';
import { centimetres, wallLength, type Proposal } from '@/lib/sustainability/review-geometry';
import { WallOverlay } from './WallOverlay';
import { wallLabelEvidence, type WallLabelEvidence } from '@/lib/sustainability/wall-labels';

const field = 'h-8 w-20 rounded border bg-background px-2 tabular-nums invalid:border-destructive';

export function WallReview({ analysis, onClose }: { analysis: PlanAnalysis; onClose: () => void }) {
  const { t } = useTranslation();
  const { target, canvas, proposals, truncated, metresPerPixel } = analysis;
  const [walls, setWalls] = useState(proposals);
  const [active, setActive] = useState(0);
  const [fixedHeight, setFixedHeight] = useState<string>();
  const height = fixedHeight ?? target.wallHeight.toFixed(2);
  const [failure, setFailure] = useState('');
  const [badWidth, setBadWidth] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const selected = walls.filter(wall => wall.include);
  const current = walls[active];
  const valid = !badWidth && Number(height) >= 0.01 && Number(height) <= 1000;
  const [labels, setLabels] = useState<readonly WallLabelEvidence[]>([]);
  const [textFailed, setTextFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void wallLabelEvidence(target.reference, proposals, { signal })
      .then(items => { if (!signal.aborted) setLabels(items); })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        console.warn('[Wall review] Unable to read drawing labels', error);
        setTextFailed(true);
      });
    return () => controller.abort();
  }, [target, proposals]);
  // Evidence belongs to the originally measured axis, never a relocated one.
  const matching = labels.filter(({ wallIndex: i }) => walls[i].a === proposals[i].a && walls[i].b === proposals[i].b);

  function edit(index: number, patch: Partial<Proposal>) {
    setWalls(previous => previous.map((wall, i) => i === index ? { ...wall, ...patch } : wall));
    setFailure('');
  }
  function focus(index: number) {
    if (active !== index) setBadWidth(false);
    setActive(index);
    list.current?.children[index]?.scrollIntoView?.({ block: 'nearest' });
  }
  function accept(batch: Proposal[]) {
    const result = commitWalls(target, batch, fixedHeight === undefined ? undefined : Number(height));
    if (!result.ok) { setFailure(result.reason); return; }
    onClose();
    toast.success(t('wallReview.created', { n: result.expressIds.length }));
  }
  return <>
    <p className="text-muted-foreground">{t('wallReview.size', {
      w: target.widthMetres.toFixed(2), h: target.heightMetres.toFixed(2),
      mm: (metresPerPixel * 1000).toFixed(1), id: String(target.storeyId),
    })}</p>
    {truncated && <p role="alert" className="font-medium">{t('wallReview.truncated')}</p>}
    {textFailed && <output>{t('wallReview.textUnavailable')}</output>}
    {matching.length > 0 && <output>{t('wallReview.textFound', { n: matching.length })}</output>}
    <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,1fr)_18rem]">
      <WallOverlay canvas={canvas} size={target} walls={walls} active={active} onFocus={focus} onEdit={edit} />
      {current ? <div className="min-w-0 space-y-3">
        <div className="flex items-center justify-between gap-1">
          <strong>{t('wallReview.selection', { n: selected.length, total: walls.length })}</strong>
          <Button size="sm" variant="ghost" onClick={() => setWalls(walls.map(wall => ({ ...wall, include: selected.length !== walls.length })))}>
            {selected.length === walls.length ? t('wallReview.clear') : t('wallReview.selectAll')}
          </Button>
        </div>
        <ul ref={list} className="max-h-[24dvh] divide-y overflow-y-auto rounded-md border">
          {walls.map((wall, i) => <li key={i} className={`flex items-center gap-2 px-2 ${active === i ? 'bg-accent' : ''}`}>
            <input type="checkbox" checked={wall.include} aria-label={t('wallReview.include', { id: i + 1 })}
              onChange={event => { edit(i, { include: event.target.checked }); focus(i); }} />
            <button type="button" className="flex h-8 flex-1 items-center justify-between text-left tabular-nums"
              aria-pressed={i === active} onClick={() => focus(i)}>
              <span>{t('wallReview.wall', { id: i + 1 })}
                {matching.some(item => item.wallIndex === i) && <small className="ml-1 rounded border px-1">{t('wallReview.mark')}</small>}
              </span>
              <span>{t('wallReview.metrics', { length: wallLength(wall, target).toFixed(2), width: centimetres(wall.thickness) })}</span>
            </button>
          </li>)}
        </ul>
        <div className="space-y-2 rounded-md border p-3">
          <div className="flex items-center justify-between">
            <strong>{t('wallReview.selected', { id: active + 1 })}</strong>
            <Button size="sm" variant="ghost" onClick={() => { edit(active, proposals[active]); setBadWidth(false); }}>
              {t('wallReview.reset')}
            </Button>
          </div>
          <label className="flex items-center justify-between gap-1">
            {t('wallReview.thickness')}
            <input className={field} type="number" step={1} min={1} max={2000} required
              key={active} value={badWidth ? '' : centimetres(current.thickness)}
              onChange={event => {
                const input = event.target;
                setBadWidth(!input.validity.valid);
                if (input.validity.valid) edit(active, { thickness: input.valueAsNumber / 100 });
              }} />
          </label>
          {matching.filter(item => item.wallIndex === active).map((item, index) => {
            const n = centimetres(item.thicknessMetres);
            return <div key={index} className="flex items-center justify-between gap-1">
              <span className="break-all">{t('wallReview.label', { text: item.text })}</span>
              <Button size="sm" variant="secondary" onClick={() => { edit(active, { thickness: n / 100 }); setBadWidth(false); }}>
                {t('wallReview.useLabel', { n })}
              </Button>
            </div>;
          })}
          <Button className="w-full" size="sm" variant="outline" disabled={!selected.length || badWidth}
            onClick={() => setWalls(walls.map(wall => wall.include ? { ...wall, thickness: current.thickness } : wall))}>
            {t('wallReview.apply')}
          </Button>
        </div>
        <label className="flex items-center justify-between">
          {t('wallReview.height')}
          <input type="number" className={field} min={0.01} max={1000} step={0.01} value={height} required
            onChange={event => setFixedHeight(event.target.value)} />
        </label>
      </div> : <output>{t('wallReview.none')}</output>}
    </div>
    {failure && <p role="alert" className="text-destructive">{failure}</p>}
    <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
      <Button variant="ghost" onClick={onClose}>{t('wallReview.cancel')}</Button>
      <Button disabled={!walls.length || !valid} variant={selected.length === walls.length ? 'default' : 'outline'} onClick={() => accept(walls)}>
        {t('wallReview.accept', { n: walls.length })}
      </Button>
      {selected.length !== walls.length && <Button disabled={!selected.length || !valid} onClick={() => accept(selected)}>
        {t('wallReview.create', { n: selected.length })}
      </Button>}
    </div>
  </>;
}

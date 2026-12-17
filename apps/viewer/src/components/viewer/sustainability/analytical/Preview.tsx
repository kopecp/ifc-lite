/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useRef, useState } from 'react';
import { useViewerStore } from '@/store';
import { useThreeScene } from '@/components/mcp/useThreeScene';
import { Button } from '@/components/ui/button';
import { useTranslation, formatLocaleNumber } from '@/i18n';
import { downloadFile, sanitizeFilename } from '@/lib/export/download';
import type { AnalyticalInput } from '@/lib/sustainability/analytical-source';
import type { AnalyticalModel, AnalyticalSurface } from '@/lib/sustainability/analytical-model';
import { colors, grossArea, shownSurface } from './surface-layout';
import { createPreviewScene, type PreviewScene, type PreviewView } from './preview-scene';

const initial: PreviewView = { zone: '', selected: '', roofs: true, energy: true, opacity: .76, models: [], drawings: [] };
const control = 'h-8 w-full rounded border bg-background px-2';
type Change = (next: Partial<PreviewView>) => void;
const limit = 4;
const labels = [
  ['wall', 'analytical.legendWall'], ['shared', 'analytical.legendShared'], ['floor', 'analytical.legendFloor'],
  ['roof', 'analytical.roof'], ['opening', 'analytical.legendWindow'], ['shade', 'analytical.legendShade'],
] as const;

function LayerToggles({ view, change, context }: { view: PreviewView; change: Change; context: boolean }) {
  const { t } = useTranslation();
  const models = useViewerStore(s => s.models);
  const references = useViewerStore(s => s.appearanceReferences);
  const sources = useViewerStore(s => s.appearanceSources);

  function group(key: 'models' | 'drawings', items: { id: string; name: string }[]) {
    const active = view[key];
    return !!items.length && <fieldset className="space-y-1">
      <legend className="font-medium">{t(key === 'models' ? 'analytical.ifc' : 'analytical.pdf')}</legend>
      <div className="max-h-28 overflow-auto">
        {items.map(item => <label key={item.id} className="flex items-center gap-2 py-1" title={item.name}>
          <input type="checkbox" checked={active.includes(item.id)} disabled={active.length >= limit && !active.includes(item.id)}
            onChange={event => change({ [key]: event.target.checked ? [...active, item.id] : active.filter(id => id !== item.id) })} />
          <span className="truncate">{item.name}</span>
        </label>)}
      </div>
    </fieldset>;
  }
  return <section className="space-y-2 border-b pb-3">
    <h3 className="font-semibold">{t('analytical.layers')}</h3>
    <div className="flex flex-wrap gap-3">
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={view.energy} onChange={event => change({ energy: event.target.checked, selected: '' })} />
        {t('analytical.analytical')}
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={view.roofs} disabled={!view.energy}
          onChange={event => change({ roofs: event.target.checked, selected: '' })} />
        {t('analytical.roof')}
      </label>
    </div>
    <label className="flex items-center gap-2">
      {t('analytical.opacity')}
      <input className="min-w-0 flex-1" type="range" min={0} step={1} max={100} disabled={!view.energy}
        value={Math.round(view.opacity * 100)} onChange={event => change({ opacity: event.target.valueAsNumber / 100 })} />
      <span className="w-9 text-right tabular-nums">{Math.round(view.opacity * 100)}%</span>
    </label>
    {context && <>
      {group('models', [...models.values()].filter(model => !!model.ifcDataStore))}
      {group('drawings', [...references.values()].map((reference, index) => {
        const name = sources.find(item => item.id === reference.sourceId)?.name
          ?? t('appearance.referenceLibrary.defaultDrawingName', { n: index + 1 });
        return { id: reference.id, name: (index + 1) + ' · ' + name };
      }))}
      {(models.size > limit || references.size > limit) && <p className="text-muted-foreground">{t('analytical.overlayCap')}</p>}
      <Button size="sm" variant="outline" type="button" className="w-full" onClick={() => change(initial)}>
        {t('analytical.showOnly')}
      </Button>
    </>}
  </section>;
}

function SurfaceDetails({ face, model }: { face: AnalyticalSurface; model: AnalyticalModel }) {
  const { t, locale } = useTranslation();
  const fmt = (n: number) => formatLocaleNumber(locale, n, { maximumFractionDigits: 3 });
  return <div className="space-y-2 rounded border bg-muted/40 p-3">
    <p className="flex flex-wrap justify-between gap-1">
      <span>{t('analytical.area')}</span><span className="tabular-nums">{t('analytical.squareMetres', { n: fmt(grossArea(face.points)) })}</span>
    </p>
    {face.wallId && <p className="flex justify-between gap-1">
      <span>{t('analytical.sourceWall')}</span><span>{face.wallId}</span>
    </p>}
    {!!face.adjacent.length && <div>
      <h4 className="font-medium">{t('analytical.adjacent')}</h4>
      {face.adjacent.map(id => <p key={id}>{model.zones.find(zone => zone.id === id)?.name ?? id}</p>)}
    </div>}
    {face.openings?.map((opening, index) => <p key={index}>
      {t('analytical.inspectOpening', { kind: opening.kind, area: fmt(grossArea(opening.points)) })}
    </p>)}
    {!!face.layers?.length && <div className="space-y-1 border-t pt-2">
      <h4 className="font-medium">{t('analytical.materials')}</h4>
      {face.layers.map((item, index) => <div key={index} className="break-words">
        {item.name} · {t('analytical.centimetres', { n: fmt(item.thickness * 100) })}
        {item.conductivity !== undefined && <span className="block text-muted-foreground" title={t('analytical.conductivity')}>
          {t('analytical.lambda', { n: fmt(item.conductivity) })}
        </span>}
      </div>)}
    </div>}
  </div>;
}

function Inspector({ model, view, change, locate }: {
  model: AnalyticalModel; view: PreviewView; change: Change; locate?: (id: string) => void;
}) {
  const { t, locale } = useTranslation();
  const selected = model.surfaces.find(face => face.id === view.selected);
  return <section className="space-y-2 border-b pb-3">
    <label className="block space-y-1">
      <span className="font-medium">{t('analytical.zone')}</span>
      <select className={control} value={view.zone} onChange={event => change({ zone: event.target.value, selected: '', energy: true })}>
        <option value="">{t('analytical.allZones')}</option>
        {model.zones.map(zone => <option key={zone.id} value={zone.id}>
          {zone.name} · {t('analytical.cubicMetres', { n: formatLocaleNumber(locale, zone.volume, { maximumFractionDigits: 2 }) })}
        </option>)}
      </select>
    </label>
    <label className="block space-y-1">
      <span className="font-medium">{t('analytical.surface')}</span>
      <select className={control} value={view.selected} disabled={!view.energy} onChange={event => change({ selected: event.target.value })}>
        <option value="">{t('analytical.select')}</option>
        {model.surfaces.filter(face => shownSurface(face, view)).map(face =>
          <option key={face.id} value={face.id}>{face.id} · {face.kind}</option>)}
      </select>
    </label>
    {selected && <SurfaceDetails face={selected} model={model} />}
    {selected?.wallId && locate && <Button variant="outline" type="button" className="w-full" size="sm"
      onClick={() => locate(selected.wallId!)}>{t('analytical.locate')}</Button>}
  </section>;
}

export function Preview({ input, model, onBack, onClose }: {
  input: AnalyticalInput; model: AnalyticalModel; onBack: () => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const fresh = useViewerStore(input.current);
  const [view, setView] = useState(initial);
  const [warnings, setWarnings] = useState<string[]>([]);
  const latest = useRef(view);
  const { containerRef, handleRef, unavailable } = useThreeScene<PreviewScene>(
    'analytical',
    container => createPreviewScene(container, model.surfaces, input.toScene ?? (p => p), {
      onPick: selected => change({ selected }),
      onWarning: text => setWarnings(list => list.includes(text) ? list : [...list, text]),
    }),
    scene => scene.update(latest.current),
  );
  function change(patch: Partial<PreviewView>) {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setView(next);
    if (!next.models.length && !next.drawings.length) setWarnings([]);
    handleRef.current?.update(next);
  }
  function save(format: 'xml' | 'hbjson') {
    if (!input.current(useViewerStore.getState())) return;
    const filename = sanitizeFilename(input.source.name) + '.analytical.' + format;
    if (format === 'xml') downloadFile(model.gbxml, filename, 'application/xml');
    else downloadFile(JSON.stringify(model.hbjson), filename, 'application/json');
  }
  const diagnostics = [...input.diagnostics, ...model.diagnostics];
  const openings = model.surfaces.reduce((sum, surface) => sum + (surface.openings?.length ?? 0), 0);
  return <>
    <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-[minmax(0,1fr)_18rem]">
      <section className="flex min-h-72 min-w-0 flex-col overflow-hidden rounded border">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b p-2">
          <span className="ml-1 font-medium">{[
            t('analytical.zoneCount', { count: model.zones.length }),
            t('analytical.surfaceCount', { count: model.surfaces.length }),
            t('analytical.openingCount', { count: openings }),
          ].join(' · ')}</span>
          <div className="flex gap-1">
            {(['iso', 'plan', 'fit'] as const).map(item =>
              <Button key={item} variant="outline" size="sm" type="button"
                onClick={() => handleRef.current?.fit(item === 'plan' ? 'top' : item === 'iso' ? 'iso' : undefined)}>
                {t(item === 'iso' ? 'analytical.iso' : item === 'plan' ? 'analytical.plan' : 'analytical.fit')}
              </Button>)}
          </div>
        </div>
        <div className="relative min-h-44 flex-1 bg-muted/40">
          <section ref={containerRef} className="absolute inset-0 overflow-hidden" aria-label={t('analytical.view')} />
          {unavailable && <p role="alert" className="p-4">{t('analytical.graphics')}</p>}
        </div>
        <div className="space-y-2 border-t p-3">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {labels.map(([role, key]) => <span key={role} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ backgroundColor: colors[role] }} />{t(key)}
            </span>)}
          </div>
          <p className="text-muted-foreground">{t('analytical.guide')}</p>
        </div>
      </section>
      <aside className="min-h-0 space-y-3 overflow-y-auto pr-2">
        <LayerToggles view={view} change={change} context={!!input.toScene} />
        {warnings.map(text => <output key={text} className="block">{text}</output>)}
        <Inspector model={model} view={view} change={change} locate={fresh && input.selectWall
          ? id => { if (input.selectWall?.(id)) onClose(); } : undefined} />
        <details open>
          <summary className="cursor-pointer font-semibold">{t('analytical.diagnostics', { n: diagnostics.length })}</summary>
          <ul className="mt-2 list-disc space-y-1.5 break-words pl-4 text-muted-foreground">
            {diagnostics.map((text, index) => <li key={index}>{text}</li>)}
          </ul>
        </details>
      </aside>
    </div>
    <footer className="flex flex-wrap items-center gap-2 border-t pt-3">
      <Button size="sm" variant="ghost" type="button" onClick={onClose}>{t('analytical.close')}</Button>
      <Button size="sm" variant="outline" type="button" onClick={onBack}>{t('analytical.retry')}</Button>
      {fresh ? <p className="min-w-36 flex-1 text-muted-foreground">{t('analytical.exportScope')}</p>
        : <p role="alert" className="flex-1 text-destructive">{t('analytical.stale')}</p>}
      <Button size="sm" variant="outline" type="button" disabled={!fresh || !model.hbjson}
        onClick={() => save('hbjson')}>{t('analytical.downloadHB')}</Button>
      <Button size="sm" type="button" disabled={!fresh || !model.gbxml} onClick={() => save('xml')}>{t('analytical.downloadXML')}</Button>
    </footer>
  </>;
}

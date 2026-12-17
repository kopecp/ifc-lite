/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useEffect, useState } from 'react';
import { useThreeScene } from '@/components/mcp/useThreeScene';
import { useViewerStore } from '@/store';
import { useTranslation, formatLocaleNumber } from '@/i18n';
import { Button } from '@/components/ui/button';
import { downloadFile, sanitizeFilename } from '@/lib/export/download';
import { canExportCfdStl, cfdStl } from '@/lib/cfd/export';
import type { CfdInput } from '@/lib/cfd/source';
import type { CfdResult } from '@/lib/cfd/types';
import { createShellScene } from './preview-scene';
import { useMeshRepairs } from './useMeshRepairs';

export function ShellPreview({ input, result: initial, onBack }: { input: CfdInput; result: CfdResult; onBack(): void }) {
  const { t, locale } = useTranslation();
  const fresh = useViewerStore(input.current);
  const [showSource, setShowSource] = useState(false), [sourceOnly, setSourceOnly] = useState(false);
  const repairs = useMeshRepairs(initial, input.source, fresh);
  const { result, enabled, edges, proposal, onEdge } = repairs;
  const scene = useThreeScene('cfd', element => createShellScene(element, initial, input.source));
  const handle = scene.handleRef;
  useEffect(() => { handle.current?.replaceResult(result); }, [handle, result]);
  useEffect(() => {
    handle.current?.setRepair({ enabled: enabled && fresh, edges, onEdge, patch: proposal?.indices ?? [] });
  }, [handle, enabled, fresh, edges, onEdge, proposal]);
  const report = result.diagnostics;
  const valid = canExportCfdStl(report);
  const omitted = input.source.visibilityExcludedTriangles ?? 0;
  const disconnected = report.components > 1;
  const canSave = fresh && !edges.length;
  const fmt = (n: number) => formatLocaleNumber(locale, n, { maximumFractionDigits: 2 });
  const basename = sanitizeFilename(input.source.sources.map(source => source.name).join('-')) + '.cfd';
  function save(stl: boolean) {
    if (!canSave || !input.current(useViewerStore.getState()) || (stl && !valid)) return;
    if (stl) downloadFile(cfdStl(result), basename + '.stl', 'model/stl');
    else downloadFile(JSON.stringify({ version: 1, origin: result.origin, sources: input.source.sources,
      visibilityExcludedTriangles: omitted, diagnostics: report,
      coordinateFrame: 'Rebased displayed federation, IFC Z-up metres' }, null, 2), basename + '.json', 'application/json');
  }
  return <>
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_min(36%,19rem)]">
      <section className="flex min-h-0 min-w-0 flex-col border-r">
        <div className="flex flex-wrap items-center gap-2 border-b p-2">
          {[false, true].map(show => <Button key={String(show)} size="sm" variant={sourceOnly === show ? 'default' : 'outline'}
            aria-pressed={sourceOnly === show} onClick={() => {
              setSourceOnly(show); scene.handleRef.current?.compare(show, showSource);
            }}>{t(show ? 'cfd.original' : 'cfd.shell')}</Button>)}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={showSource} disabled={sourceOnly} onChange={event => {
              setShowSource(event.target.checked); scene.handleRef.current?.compare(sourceOnly, event.target.checked);
            }} />{t('cfd.sourceOverlay')}
          </label>
          <Button size="sm" variant={enabled && !sourceOnly ? 'default' : 'outline'} aria-pressed={enabled && !sourceOnly}
            disabled={!fresh || !!scene.unavailable || (!enabled && report.outputTriangles > 1_000_000)}
            onClick={() => {
              if (sourceOnly) { setSourceOnly(false); handle.current?.compare(false, showSource); }
              if (!sourceOnly || !enabled) repairs.toggle();
            }}>{t('cfd.repair')}</Button>
          {repairs.canUndo && <Button size="sm" variant="outline" disabled={!fresh || sourceOnly || repairs.applying}
            onClick={repairs.undo}>{t('cfd.undo')}</Button>}
          <Button size="sm" className="ml-auto" variant="outline" onClick={() => scene.handleRef.current?.reset()}>{t('cfd.reset')}</Button>
        </div>
        <div ref={scene.containerRef} className="min-h-0 flex-1 overflow-hidden">
          {scene.unavailable && <p className="p-4 text-sm">{t('cfd.noPreview')}</p>}
        </div>
      </section>
      <aside className="space-y-3 overflow-y-auto p-3">
        {enabled && !sourceOnly && fresh && <section className="space-y-2 border-b pb-3">
          <p>{t('cfd.help')}</p>
          <p className="text-muted-foreground">{t('cfd.legend')}</p>
          {report.boundaryEdges > 0 && <label className="flex items-center gap-2">
            <input type="checkbox" checked={repairs.selectedOnly} disabled={repairs.applying}
              onChange={repairs.togglePartial} />{t('cfd.selectedOnly')}
          </label>}
          <output className="block space-y-1">
            <span className="block font-medium">{t('cfd.selected')} · {fmt(edges.length)}</span>
            {repairs.applying ? t('cfd.applying') : proposal ? <>
              <span className="block">{t(proposal.kind === 'through' ? 'cfd.through' : proposal.kind === 'bridge' ? 'cfd.bridge' : 'cfd.boundary')}</span>
              <span className="block">{t('cfd.added')} · {fmt(proposal.indices.length / 3)}</span>
              {!!proposal.removedTriangles.length && <span className="block">{t('cfd.removed')} · {fmt(proposal.removedTriangles.length)}</span>}
            </> : !repairs.error && edges.length >= 2 && t('cfd.proposing')}
          </output>
          {repairs.error && <p role="alert" className="text-destructive">{repairs.error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!proposal || repairs.applying} onClick={repairs.apply}>{t('cfd.apply')}</Button>
            <Button size="sm" variant="outline" disabled={!edges.length} onClick={repairs.clear}>{t('cfd.clear')}</Button>
          </div>
        </section>}
        {report.outputTriangles > 1_000_000 && <p>{t('cfd.largeMesh')}</p>}
        {!valid ? <p className="text-destructive">{t('cfd.failed')}</p>
          : disconnected ? <p className="font-medium text-amber-700 dark:text-amber-400">{fmt(report.components)} · {t('cfd.disconnected')}</p>
          : <p className={omitted ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700'}>{t('cfd.closed')}</p>}
        {omitted > 0 && <p className="text-amber-700 dark:text-amber-400">{t('cfd.omitted')} · {fmt(omitted)}</p>}
        <p className="font-medium">{t(report.extraction === 'alpha-wrap' ? 'cfd.wrapped' : 'cfd.direct')}</p>
        <dl className="grid grid-cols-[1fr_auto] gap-2 border-b pb-3">
          <dt>{t('cfd.closing')}</dt>
          <dd className="text-right tabular-nums">{formatLocaleNumber(locale, report.gapTolerance, { maximumFractionDigits: 6 })}</dd>
          <dt>{t('cfd.patchedHoles')}</dt>
          <dd className="text-right tabular-nums">{fmt(report.patchedHoles)}</dd>
          <dt>{t('cfd.sealedOpenings')}</dt>
          <dd className="text-right tabular-nums">{report.sealOpenings ? fmt(report.sealedOpenings) : t('cfd.off')}</dd>
          {!!report.manualRepairs && <><dt>{t('cfd.repairs')}</dt><dd className="text-right tabular-nums">{fmt(report.manualRepairs)}</dd></>}
        </dl>
        <dl className="grid grid-cols-[1fr_auto] gap-2">
          {([['cfd.input', report.inputTriangles], ['cfd.triangles', report.outputTriangles], ['cfd.outputVertices', report.outputVertices],
            ['cfd.volume', report.volume], ['cfd.area', report.area], ['cfd.components', report.components],
            ['cfd.intersections', report.selfIntersections],
            ['cfd.boundaryEdges', report.boundaryEdges], ['cfd.nonManifold', report.nonManifoldEdges],
            ['cfd.vertices', report.nonManifoldVertices], ['cfd.degenerate', report.degenerateTriangles], ['cfd.orientation', report.orientationErrors]] as const)
            .map(([key, value]) => <div key={key} className="contents"><dt>{t(key)}</dt>
              <dd className="text-right tabular-nums">{fmt(value)}{key === 'cfd.volume' ? ' m³' : key === 'cfd.area' ? ' m²' : ''}</dd>
            </div>)}
        </dl>
        {report.excludedTriangles > 0 && <details>
          <summary className="cursor-pointer font-medium">{t('cfd.excluded')} · {fmt(report.excludedTriangles)}</summary>
          <dl className="mt-2 grid grid-cols-[1fr_auto] gap-1">
            {Object.entries(report.excludedClasses).map(([name, count]) => <div key={name} className="contents">
              <dt className="truncate" title={name}>{name}</dt><dd className="text-right tabular-nums">{fmt(count)}</dd>
            </div>)}
          </dl>
        </details>}
        {report.warnings.map((warning, index) => <p key={index} className="text-muted-foreground">{warning}</p>)}
        <p>{t('cfd.coordinates')}</p>
        <p>{t('cfd.limitations')}</p>
      </aside>
    </div>
    {!fresh && <p className="px-3 text-destructive" role="alert">{t('cfd.stale')}</p>}
    <div className="flex flex-wrap justify-end gap-2 border-t p-2">
      <Button variant="outline" onClick={onBack}>{t('cfd.back')}</Button>
      <Button variant="outline" disabled={!canSave} onClick={() => save(false)}>{t('cfd.exportReport')}</Button>
      <Button disabled={!canSave || !valid} onClick={() => save(true)}>{t('cfd.exportStl')}</Button>
    </div>
  </>;
}

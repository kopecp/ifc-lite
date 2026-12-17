/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useState } from 'react';
import { useThreeScene } from '@/components/mcp/useThreeScene';
import { useViewerStore } from '@/store';
import { useTranslation, formatLocaleNumber } from '@/i18n';
import { Button } from '@/components/ui/button';
import { downloadFile, sanitizeFilename } from '@/lib/export/download';
import { cfdStl } from '@/lib/cfd/export';
import type { CfdInput } from '@/lib/cfd/source';
import type { CfdResult } from '@/lib/cfd/types';
import { createShellScene } from './preview-scene';

export function ShellPreview({ input, result, onBack }: { input: CfdInput; result: CfdResult; onBack(): void }) {
  const { t, locale } = useTranslation();
  const fresh = useViewerStore(input.current);
  const [showSource, setShowSource] = useState(false), [sourceOnly, setSourceOnly] = useState(false);
  const scene = useThreeScene('cfd', element => createShellScene(element, result, input.source));
  const report = result.diagnostics;
  const fmt = (n: number) => formatLocaleNumber(locale, n, { maximumFractionDigits: 2 });
  const basename = sanitizeFilename(input.source.sources.map(source => source.name).join('-')) + '.cfd';
  function save(stl: boolean) {
    if (!input.current(useViewerStore.getState()) || !report.watertight) return;
    if (stl) downloadFile(cfdStl(result), basename + '.stl', 'model/stl');
    else downloadFile(JSON.stringify({ version: 1, origin: result.origin, sources: input.source.sources,
      diagnostics: report, coordinateFrame: 'Rebased displayed federation, IFC Z-up metres' }, null, 2), basename + '.json', 'application/json');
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
          <Button size="sm" className="ml-auto" variant="outline" onClick={() => scene.handleRef.current?.reset()}>{t('cfd.reset')}</Button>
        </div>
        <div ref={scene.containerRef} className="min-h-0 flex-1 overflow-hidden">
          {scene.unavailable && <p className="p-4 text-sm">{t('cfd.noPreview')}</p>}
        </div>
      </section>
      <aside className="space-y-3 overflow-y-auto p-3">
        <p className={report.watertight ? 'text-emerald-700' : 'text-destructive'}>{t(report.watertight ? 'cfd.closed' : 'cfd.failed')}</p>
        <dl className="grid grid-cols-[1fr_auto] gap-2">
          {([['cfd.input', report.inputTriangles], ['cfd.planes', report.sourcePlanes], ['cfd.triangles', report.outputTriangles], ['cfd.volume', report.volume], ['cfd.components', report.components],
            ['cfd.boundaryEdges', report.boundaryEdges], ['cfd.nonManifold', report.nonManifoldEdges],
            ['cfd.vertices', report.nonManifoldVertices], ['cfd.degenerate', report.degenerateTriangles], ['cfd.orientation', report.orientationErrors]] as const)
            .map(([key, value]) => <div key={key} className="contents"><dt>{t(key)}</dt><dd className="text-right tabular-nums">{fmt(value)}{key === 'cfd.volume' ? ' m³' : ''}</dd></div>)}
        </dl>
        <p>{t('cfd.minArea')} · {formatLocaleNumber(locale, report.minimumPlaneArea, { maximumFractionDigits: 6 })}
          {report.automaticPlaneArea && ' · ' + t('cfd.autoArea')}</p>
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
      <Button variant="outline" disabled={!fresh || !report.watertight} onClick={() => save(false)}>{t('cfd.exportReport')}</Button>
      <Button disabled={!fresh || !report.watertight} onClick={() => save(true)}>{t('cfd.exportStl')}</Button>
    </div>
  </>;
}

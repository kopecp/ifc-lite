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
  const [showSource, setShowSource] = useState(false);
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
    <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-[minmax(0,1fr)_20rem]">
      <section className="flex min-h-80 flex-col rounded border">
        <label className="flex items-center gap-2 border-b p-2 text-sm">
          <input type="checkbox" checked={showSource} onChange={event => {
            setShowSource(event.target.checked); scene.handleRef.current?.showSource(event.target.checked);
          }} />{t('cfd.sourceOverlay')}
        </label>
        <div ref={scene.containerRef} className="min-h-72 flex-1 overflow-hidden">
          {scene.unavailable && <p className="p-4 text-sm">{t('cfd.noPreview')}</p>}
        </div>
      </section>
      <aside className="space-y-3 overflow-y-auto text-sm">
        <p className={report.watertight ? 'text-emerald-700' : 'text-destructive'}>{t(report.watertight ? 'cfd.closed' : 'cfd.failed')}</p>
        <dl className="grid grid-cols-2 gap-2">
          {([['cfd.triangles', report.outputTriangles], ['cfd.volume', report.volume], ['cfd.components', report.components],
            ['cfd.boundaryEdges', report.boundaryEdges], ['cfd.nonManifold', report.nonManifoldEdges], ['cfd.orientation', report.orientationErrors]] as const)
            .map(([key, value]) => <div key={key} className="contents"><dt>{t(key)}</dt><dd className="text-right tabular-nums">{fmt(value)}{key === 'cfd.volume' ? ' m³' : ''}</dd></div>)}
        </dl>
        {report.warnings.map((warning, index) => <p key={index} className="text-muted-foreground">{warning}</p>)}
        <p>{t('cfd.coordinates')}</p>
        <p>{t('cfd.limitations')}</p>
      </aside>
    </div>
    {!fresh && <p className="text-sm text-destructive" role="alert">{t('cfd.stale')}</p>}
    <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
      <Button variant="outline" onClick={onBack}>{t('cfd.back')}</Button>
      <Button variant="outline" disabled={!fresh || !report.watertight} onClick={() => save(false)}>{t('cfd.exportReport')}</Button>
      <Button disabled={!fresh || !report.watertight} onClick={() => save(true)}>{t('cfd.exportStl')}</Button>
    </div>
  </>;
}

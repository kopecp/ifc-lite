/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useEffect, useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { useTranslation } from '@/i18n';
import type { PlanAnalysis } from '@/lib/sustainability/analyse-reference';
import { commitWalls } from '@/lib/sustainability/commit-walls';
import { wallLength, type Point, type Proposal, type WallLayer } from '@/lib/sustainability/review-geometry';
import { editorReducer, identify, mergeWalls, mergeLayerComposition, splitWall, MAX_REVIEW_WALLS, type EditorHistory, type EditorWall, type Tool } from '@/lib/sustainability/review-editing';
import { clearDraft, exportDraft, initialReviewSettings, saveDraft, type ReviewSettings } from '@/lib/sustainability/review-drafts';
import { readPlanText, type PlanText } from '@/lib/sustainability/plan-text';
import { WallOverlay } from './WallOverlay';
import { WallLayers } from './WallLayers';
import { WallTools } from './WallTools';
import type { PlanReviewSurface } from '../plan/plan-review-surface';

const field = 'h-8 w-20 rounded border bg-background px-2 tabular-nums invalid:border-destructive';
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
function initialize(analysis: PlanAnalysis) {
  try { const draft = exportDraft(analysis.target.reference); if (draft) return { state: draft.state, settings: draft.settings, restored: true, error: '' }; }
  catch (error) { console.warn('[Wall review] Unable to restore draft', error); return {
    state: { walls: analysis.proposals.map(identify), selected: [] }, settings: initialReviewSettings, restored: false, error: message(error),
  }; }
  return { state: { walls: analysis.proposals.map(identify), selected: [] }, settings: initialReviewSettings, restored: false, error: '' };
}
export function WallReview({ analysis, onClose, surface, manual = false }: { analysis: PlanAnalysis; onClose: () => void; surface: PlanReviewSurface; manual?: boolean }) {
  const { t } = useTranslation(), { target, canvas, proposals, truncated, metresPerPixel } = analysis;
  const [initial] = useState(() => initialize(analysis));
  const [history, setHistory] = useState<EditorHistory>({ present: initial.state, past: [], future: [] });
  const [settings, setSettings] = useState(initial.settings), [tool, setTool] = useState<Tool>(manual ? 'draw' : 'select');
  const [resetToken, setResetToken] = useState(0);
  const [failure, setFailure] = useState(initial.error), [badWidth, setBadWidth] = useState(false);
  const [height, setHeight] = useState(String(settings.height ?? target.wallHeight));
  const [labels, setLabels] = useState<readonly PlanText[]>([]), [pickedLabel, setPickedLabel] = useState<PlanText>();
  const [textError, setTextError] = useState(''), [textBusy, setTextBusy] = useState(true), [ocr, setOcr] = useState(false);
  const { walls, selected } = history.present;
  const editing = walls.filter(wall => selected.includes(wall.id)), current = editing[0];
  const included = walls.filter(wall => wall.include);
  const valid = !badWidth && Number(height) >= 0.01 && Number(height) <= 1000;
  useEffect(() => {
    const controller = new AbortController();
    void readPlanText(analysis, controller.signal, ocr).then(items => { if (!controller.signal.aborted) setLabels(items); })
      .catch((error: unknown) => { if (!controller.signal.aborted) { console.warn('[Wall review] Text extraction failed', error); setTextError(message(error)); } })
      .finally(() => { if (!controller.signal.aborted) setTextBusy(false); });
    return () => controller.abort();
  }, [analysis, ocr]);

  function persist(next: EditorHistory, nextSettings = settings) {
    try { saveDraft(target.reference, next.present, nextSettings); }
    catch (error) { setFailure(t('wallReview.saveFailed') + ' ' + message(error)); }
  }
  function apply(next: readonly EditorWall[], ids = selected) {
    if (next.length > MAX_REVIEW_WALLS) { setFailure(t('wallReview.limit')); return; }
    const updated = editorReducer(history, { type: 'edit', next: { walls: next, selected: ids.filter(id => next.some(wall => wall.id === id)) } });
    setFailure(''); setHistory(updated); persist(updated);
  }
  function changeSettings(patch: Partial<ReviewSettings>) { const next = { ...settings, ...patch }; setSettings(next); persist(history, next); }
  function travel(type: 'undo' | 'redo') { const next = editorReducer(history, { type }); setHistory(next); setResetToken(n => n + 1); setFailure(''); setBadWidth(false); persist(next); }
  function select(id: string, additive: boolean) {
    const ids = id ? additive ? selected.includes(id) ? selected.filter(value => value !== id) : [...selected, id] : [id] : [];
    const next = editorReducer(history, { type: 'select', ids }); setHistory(next); setBadWidth(false); persist(next);
  }
  function editSelected(patch: (wall: EditorWall) => EditorWall) { apply(walls.map(wall => selected.includes(wall.id) ? patch(wall) : wall)); }
  function width(value: number) {
    value = Math.max(0.01, Math.round(value * 100) / 100);
    editSelected(wall => ({ ...wall, thickness: value, layers: wall.layers?.map(layer => ({ ...layer, thickness: layer.thickness * value / wall.thickness })) }));
    setBadWidth(false);
  }
  function add(a: Point, b: Point) {
    if (walls.some(wall => (wall.a[0] === a[0] && wall.a[1] === a[1] && wall.b[0] === b[0] && wall.b[1] === b[1])
      || (wall.a[0] === b[0] && wall.a[1] === b[1] && wall.b[0] === a[0] && wall.b[1] === a[1]))) {
      setFailure(t('wallReview.duplicate')); return;
    }
    const wall = identify({ a, b, thickness: settings.thickness, include: true, score: 1,
      ...(settings.layered ? { layers: [{ name: 'Layer 1', thickness: settings.thickness }] } : {}) });
    apply([...walls, wall], [wall.id]);
  }
  function split(id?: string, point?: Point) {
    try {
      const next = walls.flatMap(wall => (id ? wall.id === id : selected.includes(wall.id))
        ? splitWall(wall, point ?? [(wall.a[0] + wall.b[0]) / 2, (wall.a[1] + wall.b[1]) / 2], target) : [wall]);
      apply(next, next.filter(wall => !walls.some(old => old.id === wall.id) || selected.includes(wall.id) || wall.id === id).map(wall => wall.id));
    } catch (error) { setFailure(message(error)); }
  }
  function merge(faces: boolean) {
    try {
      const merged = mergeWalls(editing, target, faces, settings.tolerance);
      if (settings.layered) merged.layers = mergeLayerComposition(editing, merged.thickness, faces);
      apply([...walls.filter(wall => !selected.includes(wall.id)), merged], [merged.id]);
    } catch (error) { setFailure(message(error)); }
  }
  function remove() { apply(walls.filter(wall => !selected.includes(wall.id)), []); }
  function layers(next?: readonly WallLayer[]) {
    editSelected(wall => ({ ...wall, layers: next, thickness: next ? next.reduce((sum, item) => sum + item.thickness, 0) : wall.thickness }));
  }
  function accept(batch: readonly Proposal[]) {
    const result = commitWalls(target, batch, settings.height);
    if (!result.ok) { setFailure(result.reason); return; }
    try {
      const accepted = new Set(batch.map(wall => wall.id)), remaining = walls.filter(wall => !accepted.has(wall.id));
      if (remaining.length) saveDraft(target.reference, { walls: remaining, selected: [] }, settings);
      else clearDraft(target.reference);
    } catch (error) { console.warn('[Wall review] Unable to update accepted draft', error); toast.error(t('wallReview.saveFailed')); }
    onClose(); toast.success(t('wallReview.created', { n: result.expressIds.length }));
  }
  function keyboard(event: KeyboardEvent) {
    if (event.target instanceof HTMLElement && (event.target.matches('input,textarea,select') || event.target.isContentEditable)) return;
    const key = event.key.toLowerCase(), mod = event.ctrlKey || event.metaKey;
    if (mod && key === 'z') travel(event.shiftKey ? 'redo' : 'undo');
    else if (mod && key === 'y') travel('redo');
    else if (mod && key === 'a') { const next = editorReducer(history, { type: 'select', ids: walls.map(w => w.id) }); setHistory(next); persist(next); }
    else if (key === 'delete' || key === 'backspace') remove();
    else if (!mod && ['v', 'd', 'm', 's', 'h'].includes(key)) setTool(({ v: 'select', d: 'draw', m: 'measure', s: 'split', h: 'pan' } as const)[key as 'v' | 'd' | 'm' | 's' | 'h']);
    else return;
    event.preventDefault(); event.stopPropagation();
  }
  function pick(label: PlanText) {
    setPickedLabel(label);
    if (label.wallIndex === undefined) return;
    const original = proposals[label.wallIndex];
    const match = original && walls.find(wall => wall.a[0] === original.a[0] && wall.a[1] === original.a[1] && wall.b[0] === original.b[0] && wall.b[1] === original.b[1]);
    if (match) select(match.id, false);
  }
  return <fieldset aria-label={t('wallReview.title')} onKeyDownCapture={keyboard} className="min-w-0 space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2"><details><summary className="cursor-pointer text-muted-foreground">{t('wallReview.sheetInfo')}</summary><p className="text-muted-foreground">{t('wallReview.size', {
      w: target.widthMetres.toFixed(2), h: target.heightMetres.toFixed(2), mm: (metresPerPixel * 1000).toFixed(1), id: String(target.storeyId),
    })}</p></details>{initial.restored && <output>{t('wallReview.restored')}</output>}
      {analysis.method && <output data-wall-recognition-method={analysis.method}>{t(`wallReview.method.${analysis.method}`)}</output>}</div>
    {truncated && <p role="alert">{t('wallReview.truncated')}</p>}
    {analysis.warnings?.map((warning, index) => <p role="alert" key={index}>{warning}</p>)}
    <WallTools tool={tool} onTool={setTool} settings={settings} onSettings={changeSettings} selected={selected.length}
      undo={history.past.length > 0} redo={history.future.length > 0} onUndo={() => travel('undo')} onRedo={() => travel('redo')}
      onDelete={remove} onMerge={merge} onSplit={() => split()} />
    <div className="min-w-0 space-y-3">
      <WallOverlay canvas={canvas} size={target} walls={walls} selected={selected} tool={tool} thickness={settings.thickness}
        surface={surface} referenceId={target.reference.id} resetToken={resetToken} onWidth={width} onNewWidth={thickness => changeSettings({ thickness })}
        snap={settings.snap} ortho={settings.ortho} labels={settings.showText ? labels : []} onSelect={select} onEdit={apply} onAdd={add} onSplit={split} onLabel={pick} />
      <aside className="space-y-3">
        <div className="flex items-center justify-between"><strong>{t('wallReview.selection', { n: selected.length, total: walls.length })}</strong>
          <Button size="sm" variant="ghost" onClick={() => { const next = editorReducer(history, { type: 'select', ids: selected.length === walls.length ? [] : walls.map(w => w.id) }); setHistory(next); persist(next); }}>
            {selected.length === walls.length && walls.length ? t('wallReview.clear') : t('wallReview.selectAll')}</Button></div>
        {current && <div className="space-y-2 rounded border p-2">
          <strong>{t('wallReview.editingCount', { n: editing.length })}</strong>
          <label className="flex items-center justify-between">{t('wallReview.thickness')}
            <input className={field} type="number" step={1} min={1} max={2000} required value={badWidth ? '' : Math.round(current.thickness * 10000) / 100}
              onChange={event => { setBadWidth(!event.target.validity.valid); if (event.target.validity.valid) width(event.target.valueAsNumber / 100); }} /></label>
          {editing.some(wall => wall.thickness !== current.thickness) && <p>{t('wallReview.mixedWidths')}</p>}
          <WallLayers key={current.id + JSON.stringify(current.layers)} layers={current.layers} thickness={current.thickness} onApply={layers} />
        </div>}
        {!walls.length && <p>{t('wallReview.none')}</p>}
        <ul className="max-h-[21dvh] divide-y overflow-y-auto rounded border">
          {walls.map((wall, index) => <li key={wall.id} className={`flex items-center gap-2 px-2 ${selected.includes(wall.id) ? 'bg-accent' : ''}`}>
            <input type="checkbox" checked={wall.include} aria-label={t('wallReview.include', { id: index + 1 })}
              onChange={event => apply(walls.map(item => item.id === wall.id ? { ...item, include: event.target.checked } : item))} />
            <button type="button" className="flex h-8 flex-1 items-center justify-between text-left tabular-nums" aria-pressed={selected.includes(wall.id)}
              onClick={event => select(wall.id, event.ctrlKey || event.metaKey || event.shiftKey)}>
              <span>{t('wallReview.wall', { id: index + 1 })}{wall.layers && ' ▤'}</span>
              <span>{t('wallReview.metrics', { length: wallLength(wall, target).toFixed(2), width: Math.round(wall.thickness * 10000) / 100 })}</span>
            </button></li>)}
        </ul>
        <label className="flex items-center justify-between">{t('wallReview.height')}
          <input type="number" className={field} min={0.01} max={1000} step={0.01} value={height} required onChange={event => {
            setHeight(event.target.value); if (event.target.validity.valid) changeSettings({ height: event.target.valueAsNumber });
          }} /></label>
        <details open={Boolean(pickedLabel)}><summary className="cursor-pointer font-medium">{t('wallReview.textTitle', { n: labels.length })}</summary>
          <label className="my-2 flex items-center gap-2"><input type="checkbox" checked={ocr} onChange={event => {
            setTextBusy(true); setTextError(''); setLabels([]); setPickedLabel(undefined); setOcr(event.target.checked);
          }} />{t('wallReview.ocr')}</label>
          {textBusy && <output>{t('wallReview.textBusy')}</output>}
          {textError && <p role="alert" className="break-words text-destructive">{textError} {t('wallReview.serviceHelp')}</p>}
          <ul className="max-h-36 overflow-y-auto">{labels.map((label, index) => <li key={index}><button type="button" className="w-full break-words py-1 text-left hover:bg-accent"
            onClick={() => pick(label)}>{label.source.toUpperCase()} · {label.text}</button></li>)}</ul>
          {pickedLabel && <div className="mt-2 space-y-2 rounded border p-2"><p>{pickedLabel.text}</p>
            {pickedLabel.thicknessMetres !== undefined ? <Button size="sm" disabled={!editing.length} onClick={() => width(pickedLabel.thicknessMetres!)}>
              {t('wallReview.useLabelSelected', { n: Math.round(pickedLabel.thicknessMetres * 100) })}</Button> : <p>{t('wallReview.noThickness')}</p>}
          </div>}
        </details>
      </aside>
    </div>
    {failure && <p role="alert" className="text-destructive">{failure}</p>}
    <p className="text-muted-foreground">{t('wallReview.draftHint')}</p>
    <div className="bottom-0 flex flex-wrap items-center justify-end gap-1 border-t bg-background py-2 [@media(min-height:620px)]:sticky">
      <Button size="sm" variant="outline" disabled={!editing.length || !valid} onClick={() => accept(editing)}>{t('wallReview.create', { n: editing.length })}</Button>
      <Button size="sm" disabled={!included.length || !valid} onClick={() => accept(included)}>{t('wallReview.acceptIncluded', { n: included.length })}</Button>
    </div>
  </fieldset>;
}

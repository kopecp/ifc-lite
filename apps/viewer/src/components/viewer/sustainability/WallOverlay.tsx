/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useCallback, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '@/i18n';
import { capturePointer } from '@/lib/pointer-capture';
import { outline, type Handle, type Point, type SheetSize } from '@/lib/sustainability/review-geometry';
import { distance, snapPoint, type EditorWall, type Tool } from '@/lib/sustainability/review-editing';
import type { PlanText } from '@/lib/sustainability/plan-text';
import type { PlanReviewSurface } from '../plan/plan-review-surface';
import { WallDimensionFields, type DimensionEntry } from './WallDimensionFields';

interface Props {
  surface: PlanReviewSurface; referenceId: string; resetToken: number;
  onWidth: (metres: number) => void; onNewWidth: (metres: number) => void;
  canvas: HTMLCanvasElement; size: SheetSize; walls: readonly EditorWall[]; selected: readonly string[];
  tool: Tool; thickness: number; snap: boolean; ortho: boolean; labels: readonly PlanText[];
  onSelect: (id: string, additive: boolean) => void; onEdit: (walls: readonly EditorWall[]) => void;
  onAdd: (a: Point, b: Point) => void; onSplit: (id: string, point: Point) => void; onLabel: (label: PlanText) => void;
}
type Drag = { pointer: number; start: Point; index: number; handle: Handle; ids: readonly string[] }
  | { pointer: number; pan: true; x: number; y: number };
export function WallOverlay({ canvas, size, walls, selected, tool, thickness, snap, ortho, labels,
  onSelect, onEdit, onAdd, onSplit, onLabel, surface, referenceId, resetToken, onWidth, onNewWidth }: Props) {
  const { t } = useTranslation();
  const entry = useRef<DimensionEntry>(null);
  const drag = useRef<Drag | null>(null), layer = useRef<SVGGElement>(null);
  const attachLayer = useCallback((element: SVGGElement | null) => { layer.current = element; element?.focus(); }, []);
  const [show, setShow] = useState(true);
  const [preview, setPreview] = useState<readonly EditorWall[]>();
  const previewRef = useRef<readonly EditorWall[] | undefined>(undefined);
  const [draft, setDraft] = useState<{ tool: Tool; a: Point; b: Point }>();
  const [measure, setMeasure] = useState<readonly [Point, Point]>(), [hover, setHover] = useState<Point>();
  const [lastTool, setLastTool] = useState(tool), [lastReset, setLastReset] = useState(resetToken);
  if (lastTool !== tool || lastReset !== resetToken) {
    setLastTool(tool); setLastReset(resetToken); setDraft(undefined); setHover(undefined);
    drag.current = null; previewRef.current = undefined; setPreview(undefined);
  }
  const { width, height } = canvas;
  const projection = surface.projection(referenceId), svg = surface.svg;
  if (!projection || !svg) return <p role="alert">{t('wallReview.wrongFloor')}</p>;
  const { toScreen, fromScreen } = projection;
  const origin = toScreen([0, 0]), right = toScreen([1, 0]), bottom = toScreen([0, 1]);
  const matrix = `matrix(${(right[0] - origin[0]) / width} ${(right[1] - origin[1]) / width} ${(bottom[0] - origin[0]) / height} ${(bottom[1] - origin[1]) / height} ${origin[0]} ${origin[1]})`;
  function relative(event: { clientX: number; clientY: number }): Point {
    const rect = svg!.getBoundingClientRect(); return fromScreen([event.clientX - rect.left, event.clientY - rect.top]);
  }
  const currentDraft = draft?.tool === tool ? draft : undefined;
  const screenWidth = Math.hypot(right[0] - origin[0], right[1] - origin[1]);
  const tolerance = size.widthMetres / screenWidth * 12;
  function point(event: PointerEvent<SVGGElement>, anchor?: Point, exclude: readonly string[] = []) {
    return snapPoint(relative(event), snap && !event.altKey ? walls.filter(w => !exclude.includes(w.id)) : [], size,
      snap && !event.altKey ? tolerance : 0, (ortho || event.shiftKey) && !event.altKey ? anchor : undefined);
  }
  function start(event: PointerEvent<SVGElement>, index: number, handle: Handle) {
    if (event.button !== 0 || !['select', 'split'].includes(tool)) return;
    const host = layer.current;
    if (!host) return;
    event.stopPropagation(); event.preventDefault(); host.focus();
    const wall = walls[index];
    if (tool === 'split') { onSplit(wall.id, relative(event)); return; }
    if (event.ctrlKey || event.metaKey || event.shiftKey) { onSelect(wall.id, true); return; }
    const ids = selected.includes(wall.id) ? selected : [wall.id];
    if (!selected.includes(wall.id)) onSelect(wall.id, false);
    capturePointer(host, event.pointerId);
    drag.current = { pointer: event.pointerId, index, handle, ids, start: relative(event) };
  }
  function background(event: PointerEvent<SVGGElement>) {
    event.stopPropagation();
    if (event.button === 1 || (event.button === 0 && (tool === 'pan' || tool === 'select'))) {
      if (event.button === 0 && tool === 'select') onSelect('', false);
      event.preventDefault(); event.currentTarget.focus(); capturePointer(event.currentTarget, event.pointerId);
      drag.current = { pointer: event.pointerId, pan: true, x: event.clientX, y: event.clientY }; return;
    }
    if (event.button !== 0 || !['draw', 'measure'].includes(tool)) return;
    event.preventDefault(); event.currentTarget.focus();
    const p = point(event, currentDraft?.a);
    if (!currentDraft) { setDraft({ tool, a: p, b: p }); return; }
    if (distance(currentDraft.a, p, size) < 0.05) return;
    if (tool === 'draw') { onAdd(currentDraft.a, p); setDraft({ tool, a: p, b: p }); }
    else { setMeasure([currentDraft.a, p]); setDraft(undefined); }
  }
  function move(event: PointerEvent<SVGGElement>) {
    event.stopPropagation();
    const action = drag.current;
    if (!action && (entry.current?.editing || (tool !== 'draw' && tool !== 'measure'))) return;
    if (!action) { const p = point(event, currentDraft?.a); setHover(p); if (currentDraft) setDraft({ ...currentDraft, b: p }); return; }
    if (action.pointer !== event.pointerId) return;
    if ('pan' in action) {
      surface.panBy(event.clientX - action.x, event.clientY - action.y);
      action.x = event.clientX; action.y = event.clientY; return;
    }
    const original = walls[action.index];
    if (!original) return;
    let next: readonly EditorWall[];
    if (action.handle === 'axis') {
      const raw = relative(event), desired: Point = [original.a[0] + raw[0] - action.start[0], original.a[1] + raw[1] - action.start[1]];
      const snapped = snapPoint(desired, snap && !event.altKey ? walls.filter(w => !action.ids.includes(w.id)) : [], size, snap ? tolerance : 0);
      const points = walls.filter(w => action.ids.includes(w.id)).flatMap(w => [w.a, w.b]);
      const dx = Math.min(1 - Math.max(...points.map(p => p[0])), Math.max(-Math.min(...points.map(p => p[0])), snapped[0] - original.a[0]));
      const dy = Math.min(1 - Math.max(...points.map(p => p[1])), Math.max(-Math.min(...points.map(p => p[1])), snapped[1] - original.a[1]));
      next = walls.map(w => action.ids.includes(w.id) ? { ...w, a: [w.a[0] + dx, w.a[1] + dy], b: [w.b[0] + dx, w.b[1] + dy] } : w);
    } else {
      const other = original[action.handle === 'a' ? 'b' : 'a'], p = point(event, other, [original.id]);
      if (distance(other, p, size) < 0.05) return;
      next = walls.map(w => w.id === original.id ? { ...w, [action.handle]: p } : w);
    }
    previewRef.current = next; setPreview(next);
  }
  function finish(event: PointerEvent<SVGGElement>, cancel = false) {
    event.stopPropagation();
    if (drag.current?.pointer !== event.pointerId) return;
    if (!cancel && previewRef.current) onEdit(previewRef.current);
    drag.current = null; previewRef.current = undefined; setPreview(undefined);
  }
  function renderWall(wall: EditorWall, index: number) {
    const focused = selected.includes(wall.id), ink = focused ? '#be4200' : wall.include ? '#006d78' : '#69747c';
    const coords = { x1: wall.a[0] * width, y1: wall.a[1] * height, x2: wall.b[0] * width, y2: wall.b[1] * height };
    return <g key={wall.id} data-wall-id={wall.id} data-selected={focused} opacity={wall.include || focused ? 1 : 0.4}>
      <polygon points={outline(wall, canvas, size)} fill={ink} fillOpacity={focused ? 0.38 : 0.18} stroke={ink}
        vectorEffect="non-scaling-stroke" strokeWidth={focused ? 2 : 1} className="cursor-move" onPointerDown={event => start(event, index, 'axis')} />
      <line {...coords} stroke="white" strokeWidth="2.5" vectorEffect="non-scaling-stroke" pointerEvents="none" />
      <line {...coords} stroke={ink} strokeWidth="1.5" strokeDasharray="6 3" vectorEffect="non-scaling-stroke" pointerEvents="none" />
      <line {...coords} stroke="transparent" strokeWidth="12" vectorEffect="non-scaling-stroke" data-wall-hit={wall.id} onPointerDown={event => start(event, index, 'axis')} />
    </g>;
  }
  const ruler = currentDraft?.tool === 'measure' ? [currentDraft.a, currentDraft.b] : measure;
  const dimension = tool === 'draw' && currentDraft && distance(currentDraft.a, currentDraft.b, size) > 0.001
    ? { ...currentDraft, thickness } : selected.length === 1 ? (preview ?? walls).find(wall => wall.id === selected[0]) : undefined;
  const dimensionLength = dimension ? distance(dimension.a, dimension.b, size) : 0;
  function setLength(metres: number): boolean {
    if (!dimension || dimensionLength < 0.001 || metres < 0.05) return false;
    const b: Point = [dimension.a[0] + (dimension.b[0] - dimension.a[0]) * metres / dimensionLength,
      dimension.a[1] + (dimension.b[1] - dimension.a[1]) * metres / dimensionLength];
    if (b.some(value => value < 0 || value > 1)) return false;
    if (tool === 'draw' && currentDraft) { onAdd(currentDraft.a, b); setDraft({ tool, a: b, b }); }
    else onEdit(walls.map(wall => wall.id === selected[0] ? { ...wall, b } : wall));
    layer.current?.focus(); return true;
  }
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label className="flex items-center gap-2"><input type="checkbox" checked={show} onChange={event => setShow(event.target.checked)} />{t('wallReview.overlay')}</label>
      <button type="button" className="rounded border px-2 py-1" onClick={surface.refit}>{t('wallReview.fit')}</button>
    </div>
    <details><summary className="cursor-pointer text-muted-foreground">{t('wallReview.shortcuts')}</summary><p className="text-muted-foreground">{t('wallReview.editHint')}</p></details>
    {ruler && <output aria-label={t('wallReview.measured')}>{t('wallReview.metres', { n: distance(ruler[0], ruler[1], size).toFixed(3) })}</output>}
    {createPortal(
      // This focused layer owns the editing keys; Escape never reaches workspace shortcuts.
      <g ref={attachLayer} data-plan-layer="wall-review" aria-label={t('wallReview.drawingCanvas')} tabIndex={0} role="application"
        className={tool === 'pan' ? 'cursor-grab outline-none' : 'cursor-crosshair outline-none'}
        onPointerDown={background} onPointerMove={move} onPointerUp={event => finish(event)}
        onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)}
        onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }} onDoubleClick={event => event.stopPropagation()}
        onKeyDown={event => {
          if (entry.current && event.target === layer.current && !event.ctrlKey && !event.metaKey && !event.altKey) {
            if (/^[0-9.,]$/.test(event.key) || event.key.toLowerCase() === 'w') {
              event.preventDefault(); event.stopPropagation();
              if (event.key.toLowerCase() === 'w') entry.current.begin('width');
              else entry.current.begin('length', event.key);
              return;
            }
          }
          if (event.key === 'Escape' || event.key === 'Enter') {
            setDraft(undefined); setMeasure(undefined); setPreview(undefined); previewRef.current = undefined; drag.current = null;
            event.preventDefault(); event.stopPropagation();
          }
        }}>
        <rect data-wall-background width={surface.size.width} height={surface.size.height} fill="transparent" />
        <g transform={matrix}>
        {show && (preview ?? walls).map(renderWall)}
        {currentDraft?.tool === 'draw' && distance(currentDraft.a, currentDraft.b, size) > 0.001 && <polygon
          data-wall-preview points={outline({ a: currentDraft.a, b: currentDraft.b, thickness, score: 1 }, canvas, size)} fill="#dc7c16" fillOpacity="0.35" stroke="#be4200" strokeDasharray="4 2" pointerEvents="none" />}
        {ruler && <g pointerEvents="none"><line x1={ruler[0][0] * width} y1={ruler[0][1] * height} x2={ruler[1][0] * width} y2={ruler[1][1] * height}
          stroke="#b000b5" strokeWidth="2" vectorEffect="non-scaling-stroke" /><text x={(ruler[0][0] + ruler[1][0]) / 2 * width}
          y={(ruler[0][1] + ruler[1][1]) / 2 * height - width * 12 / screenWidth} fontSize={width * 13 / screenWidth} fill="#b000b5"
          stroke="white" strokeWidth={width * 2 / screenWidth} paintOrder="stroke">{t('wallReview.metres', { n: distance(ruler[0], ruler[1], size).toFixed(3) })}</text></g>}
        {labels.map((label, index) => <g key={index} pointerEvents={tool === 'select' ? 'auto' : 'none'} onPointerDown={event => { event.stopPropagation(); onLabel(label); }} className="cursor-pointer">
          <line x1={label.start[0] * width} y1={label.start[1] * height} x2={label.end[0] * width} y2={label.end[1] * height}
            stroke={label.source === 'pdf' ? '#854d0e' : '#6d28d9'} strokeWidth="8" strokeOpacity="0.35" vectorEffect="non-scaling-stroke" /><title>{label.text}</title></g>)}
        {/* Paint handles last so the next wall cannot intercept a corner drag. */}
        {show && tool === 'select' && (preview ?? walls).map((wall, index) => selected.includes(wall.id) &&
          (['a', 'b'] as const).map(handle => <circle key={wall.id + handle} data-wall-endpoint={handle} cx={wall[handle][0] * width} cy={wall[handle][1] * height}
            r={width * 6 / screenWidth} fill="#fff" stroke="#be4200" strokeWidth="2" vectorEffect="non-scaling-stroke" className="cursor-crosshair"
            onPointerDown={event => start(event, index, handle)} />))}
        {hover && ['draw', 'measure'].includes(tool) && <circle cx={hover[0] * width} cy={hover[1] * height} r={width * 5 / screenWidth}
          fill="none" stroke="#b000b5" strokeWidth="1.5" vectorEffect="non-scaling-stroke" pointerEvents="none" />}

        </g>
        {dimension && <WallDimensionFields entry={entry} size={surface.size} restoreFocus={() => layer.current?.focus()}
          key={tool === 'draw' ? 'draft' : selected[0]} a={toScreen(dimension.a)} b={toScreen(dimension.b)}
          length={dimensionLength} thickness={dimension.thickness} onLength={setLength} onWidth={tool === 'draw' ? onNewWidth : onWidth} />}
      </g>, svg)}
  </>;
}

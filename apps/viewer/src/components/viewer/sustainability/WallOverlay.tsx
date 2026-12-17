/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useCallback, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from '@/i18n';
import { capturePointer } from '@/lib/pointer-capture';
import { outline, type Handle, type Point, type SheetSize } from '@/lib/sustainability/review-geometry';
import { distance, snapPoint, type EditorWall, type Tool } from '@/lib/sustainability/review-editing';
import type { PlanText } from '@/lib/sustainability/plan-text';

interface Props {
  canvas: HTMLCanvasElement; size: SheetSize; walls: readonly EditorWall[]; selected: readonly string[];
  tool: Tool; thickness: number; snap: boolean; ortho: boolean; labels: readonly PlanText[];
  onSelect: (id: string, additive: boolean) => void; onEdit: (walls: readonly EditorWall[]) => void;
  onAdd: (a: Point, b: Point) => void; onSplit: (id: string, point: Point) => void; onLabel: (label: PlanText) => void;
}
type Drag = { pointer: number; start: Point; index: number; handle: Handle; ids: readonly string[] }
  | { pointer: number; pan: true; x: number; y: number; left: number; top: number };
function relative(event: { clientX: number; clientY: number }, element: SVGSVGElement): Point {
  const box = element.getBoundingClientRect();
  return [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height];
}

export function WallOverlay({ canvas, size, walls, selected, tool, thickness, snap, ortho, labels,
  onSelect, onEdit, onAdd, onSplit, onLabel }: Props) {
  const { t } = useTranslation();
  const drag = useRef<Drag | null>(null), viewport = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(100), [show, setShow] = useState(true);
  const [fitWidth, setFitWidth] = useState<number>();
  const [preview, setPreview] = useState<readonly EditorWall[]>();
  const previewRef = useRef<readonly EditorWall[] | undefined>(undefined);
  const [draft, setDraft] = useState<{ tool: Tool; a: Point; b: Point }>();
  const [measure, setMeasure] = useState<readonly [Point, Point]>(), [hover, setHover] = useState<Point>();
  const [lastTool, setLastTool] = useState(tool);
  if (lastTool !== tool) { setLastTool(tool); setDraft(undefined); setHover(undefined); }
  const { width, height } = canvas;
  const attachViewport = useCallback((host: HTMLDivElement | null) => {
    viewport.current = host;
    if (!host) return;
    const fit = () => {
      if (host.clientWidth && host.clientHeight) setFitWidth(Math.min(host.clientWidth, host.clientHeight * width / height));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(host);
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault(); setZoom(value => Math.max(50, Math.min(800, value + (event.deltaY < 0 ? 25 : -25))));
    };
    host.addEventListener('wheel', wheel, { passive: false });
    return () => { observer.disconnect(); host.removeEventListener('wheel', wheel); };
  }, [width, height]);
  const attachPage = useCallback((host: HTMLDivElement | null) => {
    if (!host) return;
    canvas.className = 'block w-full'; host.replaceChildren(canvas);
    return () => canvas.remove();
  }, [canvas]);
  const currentDraft = draft?.tool === tool ? draft : undefined;
  const screenWidth = Math.max(100, (fitWidth ?? width) * zoom / 100);
  const tolerance = size.widthMetres / screenWidth * 12;
  function point(event: PointerEvent<SVGSVGElement>, anchor?: Point, exclude: readonly string[] = []) {
    return snapPoint(relative(event, event.currentTarget), snap && !event.altKey ? walls.filter(w => !exclude.includes(w.id)) : [], size,
      snap && !event.altKey ? tolerance : 0, (ortho || event.shiftKey) && !event.altKey ? anchor : undefined);
  }
  function start(event: PointerEvent<SVGElement>, index: number, handle: Handle) {
    if (event.button !== 0 || !['select', 'split'].includes(tool)) return;
    const host = event.currentTarget.ownerSVGElement;
    if (!host) return;
    event.stopPropagation(); event.preventDefault(); host.focus();
    const wall = walls[index];
    if (tool === 'split') { onSplit(wall.id, relative(event, host)); return; }
    if (event.ctrlKey || event.metaKey || event.shiftKey) { onSelect(wall.id, true); return; }
    const ids = selected.includes(wall.id) ? selected : [wall.id];
    if (!selected.includes(wall.id)) onSelect(wall.id, false);
    capturePointer(host, event.pointerId);
    drag.current = { pointer: event.pointerId, index, handle, ids, start: relative(event, host) };
  }
  function background(event: PointerEvent<SVGSVGElement>) {
    if (event.button === 1 || (event.button === 0 && tool === 'pan')) {
      const box = viewport.current;
      if (!box) return;
      event.preventDefault(); capturePointer(event.currentTarget, event.pointerId);
      drag.current = { pointer: event.pointerId, pan: true, x: event.clientX, y: event.clientY, left: box.scrollLeft, top: box.scrollTop }; return;
    }
    if (event.button === 0 && tool === 'select') { onSelect('', false); return; }
    if (event.button !== 0 || !['draw', 'measure'].includes(tool)) return;
    event.preventDefault(); event.currentTarget.focus();
    const p = point(event, currentDraft?.a);
    if (!currentDraft) { setDraft({ tool, a: p, b: p }); return; }
    if (distance(currentDraft.a, p, size) < 0.05) return;
    if (tool === 'draw') { onAdd(currentDraft.a, p); setDraft({ tool, a: p, b: p }); }
    else { setMeasure([currentDraft.a, p]); setDraft(undefined); }
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    const action = drag.current;
    if (!action) { const p = point(event, currentDraft?.a); setHover(p); if (currentDraft) setDraft({ ...currentDraft, b: p }); return; }
    if (action.pointer !== event.pointerId) return;
    if ('pan' in action) {
      if (viewport.current) { viewport.current.scrollLeft = action.left + action.x - event.clientX; viewport.current.scrollTop = action.top + action.y - event.clientY; } return;
    }
    const original = walls[action.index];
    if (!original) return;
    let next: readonly EditorWall[];
    if (action.handle === 'axis') {
      const raw = relative(event, event.currentTarget), desired: Point = [original.a[0] + raw[0] - action.start[0], original.a[1] + raw[1] - action.start[1]];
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
  function finish(event: PointerEvent<SVGSVGElement>, cancel = false) {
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
  return <div className="flex min-h-0 min-w-0 flex-col gap-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label className="flex items-center gap-2"><input type="checkbox" checked={show} onChange={event => setShow(event.target.checked)} />{t('wallReview.overlay')}</label>
      <label className="flex items-center gap-2"><input aria-label={t('wallReview.zoom')} className="w-28" type="range" min={50} max={800} step={25}
        value={zoom} onChange={event => setZoom(event.target.valueAsNumber)} /><span className="w-10 tabular-nums">{zoom}%</span></label>
      <button type="button" className="rounded border px-2 py-1" onClick={() => { setZoom(100); if (viewport.current) { viewport.current.scrollTop = 0; viewport.current.scrollLeft = 0; } }}>{t('wallReview.fit')}</button>
    </div>
    <div ref={attachViewport} className="h-[58dvh] min-h-64 overflow-auto rounded-lg border bg-muted"><div className="relative mx-auto" style={{ width: fitWidth ? screenWidth : zoom + '%' }}><div ref={attachPage} />
      {/* This is the interactive drawing surface. It owns focus, pointer capture, Enter and Escape. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex, jsx-a11y/no-noninteractive-element-interactions */}
      <svg aria-label={t('wallReview.drawingCanvas')} tabIndex={0} role="application" className={`absolute inset-0 h-full w-full touch-none select-none ${tool === 'pan' ? 'cursor-grab' : 'cursor-crosshair'}`}
        viewBox={`0 0 ${width} ${height}`} onPointerDown={background} onPointerMove={move} onPointerUp={event => finish(event)}
        onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)} onContextMenu={event => event.preventDefault()}
        onKeyDown={event => { if (event.key === 'Escape' || event.key === 'Enter') { setDraft(undefined); setMeasure(undefined); event.preventDefault(); event.stopPropagation(); } }}>
        {show && (preview ?? walls).map(renderWall)}
        {currentDraft?.tool === 'draw' && distance(currentDraft.a, currentDraft.b, size) > 0.001 && <polygon
          points={outline({ a: currentDraft.a, b: currentDraft.b, thickness, score: 1 }, canvas, size)} fill="#dc7c16" fillOpacity="0.35" stroke="#be4200" strokeDasharray="4 2" pointerEvents="none" />}
        {ruler && <g pointerEvents="none"><line x1={ruler[0][0] * width} y1={ruler[0][1] * height} x2={ruler[1][0] * width} y2={ruler[1][1] * height}
          stroke="#b000b5" strokeWidth="2" vectorEffect="non-scaling-stroke" /><text x={(ruler[0][0] + ruler[1][0]) / 2 * width}
          y={(ruler[0][1] + ruler[1][1]) / 2 * height - height * 0.01} fontSize={width * 0.015 * 100 / zoom} fill="#b000b5"
          stroke="white" strokeWidth={2 * 100 / zoom} paintOrder="stroke">{t('wallReview.metres', { n: distance(ruler[0], ruler[1], size).toFixed(3) })}</text></g>}
        {labels.map((label, index) => <g key={index} pointerEvents={tool === 'select' ? 'auto' : 'none'} onPointerDown={event => { event.stopPropagation(); onLabel(label); }} className="cursor-pointer">
          <line x1={label.start[0] * width} y1={label.start[1] * height} x2={label.end[0] * width} y2={label.end[1] * height}
            stroke={label.source === 'pdf' ? '#854d0e' : '#6d28d9'} strokeWidth="8" strokeOpacity="0.35" vectorEffect="non-scaling-stroke" /><title>{label.text}</title></g>)}
        {/* Paint handles last so the next wall cannot intercept a corner drag. */}
        {show && tool === 'select' && (preview ?? walls).map((wall, index) => selected.includes(wall.id) &&
          (['a', 'b'] as const).map(handle => <circle key={wall.id + handle} cx={wall[handle][0] * width} cy={wall[handle][1] * height}
            r={width * 6 / screenWidth} fill="#fff" stroke="#be4200" strokeWidth="2" vectorEffect="non-scaling-stroke" className="cursor-crosshair"
            onPointerDown={event => start(event, index, handle)} />))}
        {hover && ['draw', 'measure'].includes(tool) && <circle cx={hover[0] * width} cy={hover[1] * height} r={width * 0.004 * 100 / zoom}
          fill="none" stroke="#b000b5" strokeWidth="1.5" vectorEffect="non-scaling-stroke" pointerEvents="none" />}
      </svg></div></div>
    <p className="text-muted-foreground">{t('wallReview.editHint')}</p>
    {ruler && <output aria-label={t('wallReview.measured')}>{t('wallReview.metres', { n: distance(ruler[0], ruler[1], size).toFixed(3) })}</output>}
  </div>;
}

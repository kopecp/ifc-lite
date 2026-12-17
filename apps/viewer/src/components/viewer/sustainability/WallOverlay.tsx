/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useCallback, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from '@/i18n';
import { capturePointer } from '@/lib/pointer-capture';
import { adjustWall, outline, type Handle, type Point, type Proposal, type SheetSize } from '@/lib/sustainability/review-geometry';

interface Props {
  canvas: HTMLCanvasElement;
  size: SheetSize;
  walls: readonly Proposal[];
  active: number;
  onFocus: (index: number) => void;
  onEdit: (index: number, proposal: Proposal) => void;
}
interface Drag {
  pointer: number;
  index: number;
  original: Proposal;
  start: Point;
  handle: Handle;
}

function relative(event: PointerEvent, element: SVGSVGElement): Point {
  const box = element.getBoundingClientRect();
  return [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height];
}

export function WallOverlay({ canvas, size, walls, active, onFocus, onEdit }: Props) {
  const { t } = useTranslation();
  const drag = useRef<Drag | null>(null);
  const [zoom, setZoom] = useState(100);
  const [show, setShow] = useState(true);
  const { width, height } = canvas;
  const attachPage = useCallback((host: HTMLDivElement | null) => {
    if (!host) return;
    canvas.className = 'block w-full';
    host.replaceChildren(canvas);
    return () => canvas.remove();
  }, [canvas]);

  function start(event: PointerEvent<SVGElement>, index: number, handle: Handle) {
    const host = event.currentTarget.ownerSVGElement;
    if (!host || event.button !== 0 || drag.current) return;
    event.preventDefault();
    capturePointer(host, event.pointerId);
    drag.current = { pointer: event.pointerId, index, original: walls[index], start: relative(event, host), handle };
    onFocus(index);
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const action = drag.current;
    if (action?.pointer !== event.pointerId) return;
    if (!event.buttons) { drag.current = null; return; }
    const point = relative(event, event.currentTarget);
    onEdit(action.index, adjustWall(action.original, action.handle,
      [point[0] - action.start[0], point[1] - action.start[1]], size));
  }
  function finish(event: PointerEvent<SVGSVGElement>) {
    if (drag.current?.pointer === event.pointerId) drag.current = null;
  }

  function renderWall(wall: Proposal, index: number) {
    const focused = index === active;
    const ink = focused ? '#be4200' : wall.include ? '#006d78' : '#69747c';
    const [x1, y1] = wall.a, [x2, y2] = wall.b;
    const coords = { x1: x1 * width, y1: y1 * height, x2: x2 * width, y2: y2 * height };
    return <g key={index} opacity={wall.include || focused ? 1 : 0.4}>
      <polygon points={outline(wall, canvas, size)} fill={ink} fillOpacity={focused ? 0.38 : 0.18}
        stroke={ink} vectorEffect="non-scaling-stroke" strokeWidth={focused ? 2 : 1}
        className="cursor-move touch-none" onPointerDown={event => start(event, index, 'axis')} />
      <line {...coords} stroke="white" strokeWidth="2.5" vectorEffect="non-scaling-stroke" pointerEvents="none" />
      <line {...coords} stroke={ink} strokeWidth="1.5" strokeDasharray="6 3" vectorEffect="non-scaling-stroke" pointerEvents="none" />
      <line {...coords} stroke="transparent" strokeWidth="10" vectorEffect="non-scaling-stroke" className="cursor-move touch-none"
        onPointerDown={event => start(event, index, 'axis')} />
      {focused && (['a', 'b'] as const).map(handle => <circle key={handle}
        cx={wall[handle][0] * width} cy={wall[handle][1] * height} r={width * 0.009 * 100 / zoom}
        fill="#fff" stroke={ink} strokeWidth="2" vectorEffect="non-scaling-stroke"
        className={y1 === y2 ? 'cursor-ew-resize touch-none' : 'cursor-ns-resize touch-none'}
        onPointerDown={event => start(event, index, handle)} />)}
    </g>;
  }
  return <div className="min-w-0 space-y-2">
    <div className="flex items-center justify-between gap-2">
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={show} onChange={event => setShow(event.target.checked)} />
        {t('wallReview.overlay')}
      </label>
      <label className="flex items-center gap-2">
        <input aria-label={t('wallReview.zoom')} className="w-24" type="range" min={100} max={500} step={25}
          value={zoom} onChange={event => setZoom(event.target.valueAsNumber)} />
        <span className="w-10 tabular-nums">{zoom}%</span>
      </label>
    </div>
    <div className="max-h-[51dvh] overflow-auto rounded-lg border bg-muted">
      <div className="relative" style={{ width: zoom + '%' }}>
        <div ref={attachPage} />
        {show && <svg aria-hidden="true" className="absolute inset-0 h-full w-full select-none"
          viewBox={`0 0 ${width} ${height}`} onPointerMove={move}
          onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
          {walls.map((wall, index) => index === active ? null : renderWall(wall, index))}
          {walls[active] && renderWall(walls[active], active)}
        </svg>}
      </div>
    </div>
    <p className="text-muted-foreground">{t('wallReview.editHint')}</p>
  </div>;
}

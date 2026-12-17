/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useLayoutEffect, useRef, type PointerEvent } from 'react';
import { useViewerStore } from '@/store';
import { useSheetWorkspace, type SheetTransform } from '@/lib/sustainability/sheet-workspace';
import { referenceRenderCorners } from '@/lib/appearance/reference-runtime/frame';
import { capturePointer, releasePointer } from '@/lib/pointer-capture';
import type { Workplane } from '@/lib/commands/modeling/types';
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import type { Vec2 } from '@/lib/snap/types';
import type { Fit } from '@/lib/rooms/plate-geometry';
import { useTranslation } from '@/i18n';
import { toScreen } from './PlanLayers';
import { screenToLocal } from './plan-fit';
import { planDeltaIfc, referenceUV, transformReference, type PlanReference } from './plan-reference-edit';
import { reviewProjection } from './plan-review-surface';

interface Drag {
  kind: 'move' | 'rotate'; pointerId: number; start: Vec2; pivot: Vec2;
  record: RegisteredAppearanceReference; base: SheetTransform;
}
interface Instant { record: RegisteredAppearanceReference; transform: SheetTransform }

/** Editing is a draft gesture. The inspector owns calibration, validation,
 * saving and undo; this layer never mutates the registered reference. */
export function PlanReferenceEditLayer({ references, selectedId, plane, fit, size, setInstant }: {
  references: readonly PlanReference[]; selectedId: string | null; plane: Workplane; fit: Fit;
  size: { width: number; height: number }; setInstant: (value: Instant | null) => void;
}) {
  const { t } = useTranslation();
  const sheet = useSheetWorkspace();
  const drag = useRef<Drag | null>(null);
  const group = useRef<SVGGElement>(null);
  const selected = references.find(item => item.record.id === selectedId);
  const editing = selected && selected.record.id === (sheet.referenceId ?? sheet.preview?.id)
    && sheet.preview && !selected.record.locked;
  const projection = selected ? reviewProjection(selected.corners, fit) : null;
  // The initiating inspector button unmounts. Let Escape reach the plan
  // even before the first landmark, without a permanent tab stop on an empty SVG.
  useLayoutEffect(() => {
    if (editing && sheet.picking === 'a') group.current?.focus({ preventScroll: true });
  }, [editing, sheet.picking]);

  const localAt = (e: { clientX: number; clientY: number }): Vec2 | null => {
    const box = group.current?.ownerSVGElement?.getBoundingClientRect();
    return box ? screenToLocal(fit, e.clientX - box.left, e.clientY - box.top) : null;
  };
  const update = (value: Instant) => { sheet.onTransform(value.transform); setInstant(value); };
  const cancel = () => {
    const current = drag.current;
    drag.current = null;
    if (current) {
      update({ record: current.record, transform: current.base });
      if (group.current) releasePointer(group.current, current.pointerId);
    }
  };
  const start = (kind: Drag['kind'], e: PointerEvent<SVGElement>) => {
    if (!editing || !selected || !sheet.transform || e.button !== 0 || e.ctrlKey || e.metaKey) return;
    const at = localAt(e), anchor = selected.record.calibration?.worldAnchor;
    if (!at || !anchor || !group.current) return;
    const render = referenceRenderCorners({ ...selected.record, cornersIfcWorld: [anchor, anchor, anchor, anchor] }, useViewerStore.getState());
    if (!render) return;
    const local = plane.renderToLocal(render[0]);
    e.stopPropagation(); e.preventDefault();
    group.current.focus();
    drag.current = { kind, pointerId: e.pointerId, start: at, pivot: [local[0], local[1]], record: selected.record, base: { ...sheet.transform } };
    capturePointer(group.current, e.pointerId);
  };
  const move = (e: PointerEvent<SVGGElement>) => {
    const current = drag.current, at = localAt(e);
    if (!current || !at || e.pointerId !== current.pointerId) return;
    e.stopPropagation();
    if (e.buttons === 0) { cancel(); return; }
    let next: SheetTransform;
    if (current.kind === 'move') {
      let [dx, dy] = planDeltaIfc(plane, current.start, at);
      if (e.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }
      next = { ...current.base, x: current.base.x + dx, y: current.base.y + dy };
    } else {
      const a = planDeltaIfc(plane, current.pivot, current.start), b = planDeltaIfc(plane, current.pivot, at);
      if (Math.hypot(...a) < 1e-8 || Math.hypot(...b) < 1e-8) return;
      const delta = Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]) * 180 / Math.PI;
      const rotation = current.base.rotation + delta;
      next = { ...current.base, rotation: e.shiftKey ? Math.round(rotation / 15) * 15 : rotation };
    }
    update({ record: transformReference(current.record, current.base, next), transform: next });
  };
  const points = selected?.corners.map(p => toScreen(fit, [p.x, p.y]));
  const centre: Vec2 | null = points ? [points.reduce((sum, p) => sum + p[0], 0) / 4, points.reduce((sum, p) => sum + p[1], 0) / 4] : null;
  const edge: Vec2 | null = points ? [(points[0][0] + points[1][0]) / 2, (points[0][1] + points[1][1]) / 2] : null;
  const distance = edge && centre ? Math.hypot(edge[0] - centre[0], edge[1] - centre[1]) || 1 : 1;
  const rotate: Vec2 | null = edge && centre ? [edge[0] + (edge[0] - centre[0]) * 30 / distance, edge[1] + (edge[1] - centre[1]) * 30 / distance] : null;
  return <g ref={group} data-plan-layer="reference-edit" tabIndex={-1}
    onPointerMove={move} onPointerUp={e => {
      if (!drag.current) return;
      e.stopPropagation(); drag.current = null; releasePointer(e.currentTarget, e.pointerId);
    }}
    onPointerCancel={e => { if (drag.current) { e.stopPropagation(); cancel(); } }}
    onLostPointerCapture={() => { if (drag.current) cancel(); }}
    onKeyDown={e => { if (e.key === 'Escape' && (drag.current || sheet.picking)) {
      e.stopPropagation(); e.preventDefault(); cancel(); if (sheet.picking) sheet.onCancelPick();
    } }}>
    {references.map(item => <polygon key={item.record.id} data-plan-reference-id={item.record.id}
      points={item.corners.map(p => toScreen(fit, [p.x, p.y]).join(',')).join(' ')} fill="none" stroke="none" pointerEvents="none" />)}
    {points && <polygon data-plan-reference-selected={selectedId} points={points.map(p => p.join(',')).join(' ')}
      fill="none" stroke="var(--overlay-accent)" strokeWidth={2} strokeDasharray="7 4" pointerEvents="none" />}
    {editing && sheet.picking && selected && <rect data-plan-reference-picking={sheet.picking}
      width={size.width} height={size.height} fill="transparent" className="cursor-crosshair"
      onPointerDown={e => {
        if (e.button !== 0 || e.ctrlKey || e.metaKey) return;
        e.stopPropagation(); e.preventDefault(); group.current?.focus();
        const at = localAt(e), uv = at && referenceUV(selected.corners, at);
        if (uv && uv.every(n => n >= 0 && n <= 1)) sheet.onPick(uv);
      }} />}
    {editing && sheet.transform && !sheet.picking && centre && edge && rotate && <>
      <line x1={edge[0]} y1={edge[1]} x2={rotate[0]} y2={rotate[1]} stroke="var(--overlay-accent)" pointerEvents="none" />
      <g transform={`translate(${centre[0]} ${centre[1]})`} data-plan-reference-handle="move"
        aria-label={t('sheetEditor.moveHandle')} className="cursor-move" onPointerDown={e => start('move', e)}>
        <title>{t('sheetEditor.moveHandle')}</title><rect x={-13} y={-13} width={26} height={26} rx={4} fill="var(--color-background)" stroke="var(--overlay-accent)" strokeWidth={2} />
        <path d="M-8 0H8M0-8V8M-5-3L-8 0L-5 3M5-3L8 0L5 3M-3-5L0-8L3-5M-3 5L0 8L3 5" fill="none" stroke="var(--overlay-accent)" />
      </g>
      <g transform={`translate(${rotate[0]} ${rotate[1]})`} data-plan-reference-handle="rotate"
        aria-label={t('sheetEditor.rotateHandle')} className="cursor-grab" onPointerDown={e => start('rotate', e)}>
        <title>{t('sheetEditor.rotateHandle')}</title><circle r={12} fill="var(--color-background)" stroke="var(--overlay-accent)" strokeWidth={2} />
        <path d="M6 0A6 6 0 1 1 0-6M0-9V-3H-6" fill="none" stroke="var(--overlay-accent)" strokeWidth={1.5} />
      </g>
    </>}
    {editing && projection && sheet.points.map((point, index) => {
      if (!point) return null;
      const p = projection.toScreen(point), letter = index ? 'b' : 'a';
      return <g key={letter} data-plan-reference-point={letter} transform={`translate(${p[0]} ${p[1]})`} pointerEvents="none">
        <circle r={6} fill="var(--color-background)" stroke="var(--overlay-accent)" strokeWidth={2} />
        <text x={9} y={-8} fill="var(--color-foreground)" fontSize={13}>{letter.toUpperCase()}</text>
      </g>;
    })}
  </g>;
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useState } from 'react';
import { useTranslation } from '@/i18n';
import { formatLocaleNumber } from '@/i18n/intlFormat';
import { registerEnglish } from '@/i18n/registry';
import { planGridEn } from '@/i18n/catalogues/plan-grid.en';
import type { Vec2 } from '@/lib/snap/types';
import type { GridBayDimension } from './plan-design-grid';

registerEnglish(planGridEn);

/** Bay dimensions share the plan's metre projection; offset and text stay screen sized. */
export function GridDimensionLayer({ dimensions, toScreen, onSpacing, onBaySpacing }: {
  dimensions: readonly GridBayDimension[];
  toScreen: (point: Vec2) => readonly [number, number];
  onSpacing?: (family: GridBayDimension['family'], metres: number) => void;
  onBaySpacing?: (bay: GridBayDimension, metres: number) => string | null;
}) {
  const { t, locale } = useTranslation();
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const editable = Boolean(onSpacing || onBaySpacing);
  return <g data-plan-layer="grid-dimensions" className="stroke-overlay-accent" strokeWidth={0.75} pointerEvents="none">
    {dimensions.map(dimension => {
      const a = toScreen(dimension.a), b = toScreen(dimension.b);
      const tip = toScreen([dimension.a[0] + dimension.outward[0], dimension.a[1] + dimension.outward[1]]);
      const length = Math.hypot(tip[0] - a[0], tip[1] - a[1]);
      if (!length) return null;
      const ox = (tip[0] - a[0]) / length, oy = (tip[1] - a[1]) / length;
      const p = [a[0] + ox * 32, a[1] + oy * 32], q = [b[0] + ox * 32, b[1] + oy * 32];
      const x = (p[0] + q[0]) / 2, y = (p[1] + q[1]) / 2;
      const distance = formatLocaleNumber(locale, dimension.metres, { maximumFractionDigits: 3 });
      const shown = t('planGrid.distance', { distance });
      const label = t('planGrid.dimension', { from: dimension.fromTag, to: dimension.toTag, distance });
      const editLabel = onBaySpacing ? t('planGrid.bayEdit', { from: dimension.fromTag, to: dimension.toTag }) : t('planGrid.spacingEdit', { family: dimension.family });
      return <g key={dimension.key} data-plan-grid-dimension={dimension.family}>
        <title>{label}</title>
        <path d={`M${a[0] + ox * 16} ${a[1] + oy * 16}L${p[0] + ox * 5} ${p[1] + oy * 5}M${b[0] + ox * 16} ${b[1] + oy * 16}L${q[0] + ox * 5} ${q[1] + oy * 5}M${p[0]} ${p[1]}L${q[0]} ${q[1]}`} />
        <foreignObject x={x - 37} y={y - 11} width={74} height={24} className="overflow-visible" pointerEvents={editable ? 'auto' : 'none'}
          onPointerDown={event => event.stopPropagation()} onPointerMove={event => event.stopPropagation()}
          onPointerUp={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
          {editable && editing === dimension.key ? <GridSpacingInput value={dimension.metres}
            label={editLabel}
            onApply={value => {
              const message = onBaySpacing?.(dimension, value);
              onSpacing?.(dimension.family, value);
              setError(message ? { key: dimension.key, message } : null); setEditing(null);
            }} onCancel={() => setEditing(null)} />
            : editable ? <button type="button" className="h-6 w-full rounded border border-overlay-accent bg-background px-1 text-2xs text-foreground tabular-nums"
              aria-label={editLabel} title={`${label}. ${editLabel}`}
              onClick={() => { setError(null); setEditing(dimension.key); }}>{shown}</button>
              : <span className="block rounded bg-background px-1 text-center text-2xs text-foreground tabular-nums">{shown}</span>}
        </foreignObject>
        {error?.key === dimension.key && <foreignObject x={x - 150} y={y + 18} width={300} height={100}>
          <p role="alert" className="rounded border bg-background p-2 text-xs text-destructive">{error.message}</p>
        </foreignObject>}
      </g>;
    })}
  </g>;
}

function selectSpacing(input: HTMLInputElement | null) {
  input?.focus();
  input?.select();
}

function GridSpacingInput({ value, label, onApply, onCancel }: {
  value: number; label: string; onApply: (value: number) => void; onCancel: () => void;
}) {
  const [text, setText] = useState(String(Number(value.toFixed(6))));
  const [invalid, setInvalid] = useState(false);
  function apply() {
    const next = Number(text.trim().replace(',', '.'));
    if (!text.trim() || !Number.isFinite(next) || next <= 0) { setInvalid(true); return; }
    onApply(next);
  }
  return <input ref={selectSpacing} type="text" inputMode="decimal" aria-label={label} aria-invalid={invalid}
    className="h-6 w-full rounded border border-overlay-accent bg-background px-1 text-center text-xs text-foreground aria-invalid:border-destructive"
    value={text} onChange={event => { setText(event.currentTarget.value); setInvalid(false); }}
    onBlur={onCancel} onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Enter') { event.preventDefault(); apply(); }
      if (event.key === 'Escape') { event.preventDefault(); onCancel(); }
    }} />;
}

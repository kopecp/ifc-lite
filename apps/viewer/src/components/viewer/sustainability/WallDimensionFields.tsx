/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useImperativeHandle, useState, type Ref } from 'react';
import { useTranslation } from '@/i18n';
import type { Point } from '@/lib/sustainability/review-geometry';

export interface DimensionEntry {
  begin(field: 'length' | 'width', initial?: string): void;
  editing: boolean;
}
function focusEntry(input: HTMLInputElement | null) {
  input?.focus();
  if (input?.dataset.replace === 'true') input.select();
}

/** Direct entry stays screen-sized and follows the selected axis or sketch preview. */
export function WallDimensionFields({ a, b, length, thickness, onLength, onWidth, entry, restoreFocus, size }: {
  entry: Ref<DimensionEntry>; restoreFocus(): void; size: { width: number; height: number };
  a: Point; b: Point; length: number; thickness: number;
  onLength: (metres: number) => boolean; onWidth: (metres: number) => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<'length' | 'width'>(), [text, setText] = useState(''), [invalid, setInvalid] = useState(false);
  const label = editing === 'length' ? t('wallReview.length') : t('wallReview.thickness');
  const [replace, setReplace] = useState(true);
  function begin(field: 'length' | 'width', initial?: string) {
    setReplace(initial === undefined);
    setEditing(field); setInvalid(false);
    setText(initial ?? String(field === 'length' ? Number(length.toFixed(3)) : Math.round(thickness * 100)));
  }
  useImperativeHandle(entry, () => ({ begin, editing: !!editing }));
  const x = Math.max(0, Math.min(size.width - 164, (a[0] + b[0]) / 2 - 82));
  const y = Math.max(0, Math.min(size.height - 32, (a[1] + b[1]) / 2 - 38));
  return <foreignObject x={x} y={y} width={164} height={32}
    onPointerDown={event => event.stopPropagation()} onPointerMove={event => event.stopPropagation()} onPointerUp={event => event.stopPropagation()}>
    <div className="flex h-7 items-center justify-center gap-1 rounded border border-overlay-accent bg-background px-1 text-xs shadow-sm">
      {editing ? <input aria-label={label} aria-invalid={invalid} ref={focusEntry} data-replace={replace}
        value={text} className="h-6 w-full bg-background px-1 text-center aria-invalid:text-destructive" inputMode="decimal"
        onChange={event => { setText(event.target.value); setInvalid(false); }} onBlur={() => setEditing(undefined)} onKeyDown={event => {
          event.stopPropagation();
          if (event.key === 'Escape') { event.preventDefault(); setEditing(undefined); restoreFocus(); }
          if (event.key !== 'Enter') return;
          event.preventDefault(); const value = Number(text.trim().replace(',', '.'));
          if (!Number.isFinite(value) || value <= 0 || (editing === 'width' && (value < 1 || value > 2000))) { setInvalid(true); return; }
          if (editing === 'length' && !onLength(value)) { setInvalid(true); return; }
          if (editing === 'width') onWidth(Math.round(value) / 100);
          setEditing(undefined); restoreFocus();
        }} /> : <>
        <button type="button" aria-label={t('wallReview.length')} className="tabular-nums" onClick={() => begin('length')}>{t('wallReview.metres', { n: length.toFixed(2) })}</button>
        <span aria-hidden>×</span><button type="button" aria-label={t('wallReview.thickness')} className="tabular-nums" onClick={() => begin('width')}>{t('wallReview.centimetres', { n: Math.round(thickness * 100) })}</button>
      </>}
    </div>
  </foreignObject>;
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { RotateCcw, RotateCw, Ruler, X } from 'lucide-react';
import { useTranslation } from '@/i18n';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { pixelsPerMetre } from '@/lib/sustainability/sheet-calibration';
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import type { SheetRegistration } from './useSheetRegistration';

function NumberField({ label, value, set, positive, onInvalid }: {
  label: string; value: number; set(next: number): void; positive?: boolean; onInvalid: SheetRegistration['onInvalid'];
}) {
  const ref = useRef<HTMLInputElement>(null);
  const { t } = useTranslation();
  const hintId = useId();
  const [invalid, setInvalid] = useState(false);
  useLayoutEffect(() => {
    if (ref.current && ref.current !== document.activeElement) {
      ref.current.value = String(Number(value.toFixed(3)));
      setInvalid(false);
      onInvalid(label, false);
    }
  }, [label, value, onInvalid]);
  useLayoutEffect(() => () => onInvalid(label, false), [label, onInvalid]);
  return <label className="block min-w-0 space-y-1 text-2xs text-muted-foreground">
    <span>{label}</span>
    <Input ref={ref} aria-label={label} name={hintId} autoComplete="off" type="number" step="any" min={positive ? 0 : undefined}
      aria-invalid={invalid} aria-describedby={invalid ? hintId : undefined}
      className="h-8 text-xs tabular-nums text-foreground aria-invalid:border-destructive"
      onChange={event => {
        const input = event.currentTarget;
        const next = input.valueAsNumber;
        const bad = !Number.isFinite(next) || (!!positive && next <= 0);
        setInvalid(bad);
        onInvalid(label, bad);
        if (!bad) set(next);
      }} />
    {invalid && <span id={hintId} role="alert" className="block text-destructive">
      {positive ? t('sheetEditor.positive') : t('sheetEditor.number')}
    </span>}
  </label>;
}

export function SheetTransformFields({ form, original }: { form: SheetRegistration; original: RegisteredAppearanceReference }) {
  const { t } = useTranslation();
  const { settings, onSettingsChange, calibration } = form.props;
  if (!calibration?.value || !original.calibration) return null;
  const current = calibration.value;
  const scale = 100 * pixelsPerMetre(calibration.frame, original.calibration) / pixelsPerMetre(calibration.frame, current);
  const rotate = (rotationDegrees: number) => onSettingsChange({ rotationDegrees });
  return <fieldset disabled={form.applying || !!form.pick} className="space-y-3">
    <div className="grid grid-cols-2 gap-3">
      <NumberField label={t('sheetEditor.x')} value={settings.offsetU} onInvalid={form.onInvalid} set={offsetU => onSettingsChange({ offsetU })} />
      <NumberField label={t('sheetEditor.y')} value={settings.offsetV} onInvalid={form.onInvalid} set={offsetV => onSettingsChange({ offsetV })} />
    </div>
    <div className="grid grid-cols-2 items-end gap-3">
      <NumberField label={t('sheetEditor.rotation')} value={settings.rotationDegrees} onInvalid={form.onInvalid} set={rotate} />
      <div className="flex gap-1">
      <IconButton type="button" variant="outline" size="icon-sm" label={t('sheetEditor.ccw')} onClick={() => rotate(settings.rotationDegrees + 90)}><RotateCcw /></IconButton>
      <IconButton type="button" variant="outline" size="icon-sm" label={t('sheetEditor.cw')} onClick={() => rotate(settings.rotationDegrees - 90)}><RotateCw /></IconButton>
      </div>
      <div className="col-span-2">
        <NumberField label={t('sheetEditor.size')} value={scale} positive onInvalid={form.onInvalid}
          set={next => calibration.onChange({ ...current, distanceMetres: current.distanceMetres * next / scale })} />
      </div>
    </div>
    <p className="text-2xs leading-relaxed text-muted-foreground">{t('sheetEditor.scaleHint')}</p>
  </fieldset>;
}

export function SheetMeasure({ form }: { form: SheetRegistration }) {
  const { t } = useTranslation();
  const { pick, props, distance, setDistance, setPick, applyMeasurement, measured } = form;
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    // On touchscreens leave the on-screen keyboard closed until requested.
    if (pick?.b && !window.matchMedia('(pointer: coarse)').matches) input.current?.focus();
  }, [pick?.b]);
  if (!pick) return <Button type="button" className="w-full" variant="outline" size="sm"
    disabled={form.blocked || !form.preview || props.status === 'preparing'} onClick={() => setPick({})}>
    <Ruler />{t('sheetEditor.measure')}
  </Button>;
  const valid = !!measured && Number.isFinite(Number(distance)) && Number(distance) > 0;
  return <div className="space-y-3 rounded-md border border-primary/30 bg-primary/5 p-3">
    <div className="flex items-center justify-between gap-2 text-xs">
      <output>{pick.repeated ? t('sheetEditor.same') : pick.b ? t('sheetEditor.distance') : pick.a ? t('sheetEditor.pickB') : t('sheetEditor.pickA')}</output>
      <IconButton type="button" label={t('common.cancel')} size="icon-xs" onClick={() => setPick(null)}><X /></IconButton>
    </div>
    {pick.b && <>
      <Input ref={input} aria-label={t('sheetEditor.distance')} name="distance" autoComplete="off" type="number" min={0} step="any" value={distance}
        aria-invalid={!!distance && !valid}
        onFocus={event => event.currentTarget.select()} onChange={event => setDistance(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && valid) { event.stopPropagation(); event.preventDefault(); applyMeasurement(); }
          if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); setPick(null); }
        }} />
      {distance && !valid && <p role="alert" className="text-xs text-destructive">{t('sheetEditor.positive')}</p>}
      <Button type="button" size="sm" className="w-full" disabled={!valid} onClick={applyMeasurement}>{t('sheetEditor.calibrate')}</Button>
    </>}
  </div>;
}

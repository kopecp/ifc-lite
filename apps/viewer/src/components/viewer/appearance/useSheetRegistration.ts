/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useCallback, useEffectEvent, useLayoutEffect, useMemo, useState } from 'react';
import { useChanged } from '@/hooks/useChanged';
import { useViewerStore } from '@/store';
import { imageCalibrationFrame, rasterLandmarkFraction } from '@/lib/appearance/raster-calibration';
import { pdfCalibrationFrame } from '@/lib/appearance/pdf/calibration';
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import { sheetLevelSettings, type SheetLevel } from '@/lib/sustainability/sheet-levels';
import { showSheets, useSheetWorkspace, type SheetTransform, type SheetUV } from '@/lib/sustainability/sheet-workspace';
import { measureSheet, provisionalPage } from '@/lib/sustainability/sheet-calibration';
import { useAppearancePanel } from './useAppearancePanel';
import { useReferenceAppearance } from './useReferenceAppearance';

type Pick = { a?: SheetUV; b?: SheetUV; repeated?: boolean };
export function useSheetRegistration(level: SheetLevel, original?: RegisteredAppearanceReference) {
  const base = useAppearancePanel('reference', false, level.settings);
  const source = base.sources.find(item => item.id === base.sourceId);
  // Frozen between renders. A pending two-point measurement is never a
  // substitute for a completed calibration in the native registration.
  const provisional = useMemo(() => !original && source && !source.calibration
    ? provisionalPage(source.calibrationFrame ?? (source.pdf ? pdfCalibrationFrame(source.pdf.recipe)
      : imageCalibrationFrame(source.width, source.height))) : undefined, [original, source]);
  const [preview, setPreview] = useState<RegisteredAppearanceReference | null>(original ?? null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [distance, setDistance] = useState('');
  const [invalid, setInvalid] = useState(new Set<string>());
  const [measuredOnPlan, setMeasuredOnPlan] = useState(false);
  const [editSourceId] = useState(() => `appearance-draft:${crypto.randomUUID()}`);
  const props = useReferenceAppearance(base, true, {
    level, editSourceId, provisional, onPreview: setPreview, onPlaced: () => showSheets('browse'),
  });

  // Hook order matters: a sheet always starts blank or with the immutable
  // placed image, regardless of any unrelated draft open in Appearance.
  const initialize = useEffectEvent(() => {
    if (original) {
      props.onEditReference?.(original.id);
      // Also handles a level whose elevation changed since registration.
      props.onSettingsChange({ offsetW: level.settings.offsetW });
    }
  });
  useLayoutEffect(() => {
    initialize();
    return () => {
      useSheetWorkspace.setState(useSheetWorkspace.getInitialState(), true);
      // Only a private working copy was created by this inspector. Keep the
      // registered image and any independently opened Appearance source.
      const state = useViewerStore.getState();
      if (state.appearanceSources.some(item => item.id === editSourceId)) state.removeAppearanceSource(editSourceId);
    };
  }, [editSourceId]);

  if (useChanged([level]) && (!original || props.editingReference)) {
    setPick(null);
    props.onSettingsChange(sheetLevelSettings(level, original || props.calibration?.value ? props.settings : undefined));
  }
  if (useChanged([source?.id, source?.assetId, source?.pdf?.recipe]) && !original) {
    setPreview(null); setPick(null); setMeasuredOnPlan(false);
  }

  const onInvalid = useCallback((key: string, value: boolean) => {
    setInvalid(previous => {
      if (previous.has(key) === value) return previous;
      const next = new Set(previous);
      if (value) next.add(key); else next.delete(key);
      return next;
    });
  }, []);
  const calibration = props.calibration;
  const measured = preview && calibration && pick?.a && pick.b
    ? measureSheet(preview, calibration.frame, pick.a, pick.b) : null;
  const applying = props.status === 'applying';
  const blocked = applying || !!props.sourceBusy || !!props.pdfPassword || !!props.pdf?.error || !!props.unavailableReason;
  const applyMeasurement = () => {
    if (!calibration || !measured || !Number.isFinite(Number(distance)) || Number(distance) <= 0) return;
    if (calibration.value) props.onSettingsChange(measured.settings);
    else props.onSettingsChange(level.settings);
    calibration.onChange({ sourcePoints: measured.sourcePoints, distanceMetres: Number(distance) });
    setMeasuredOnPlan(true);
    setPick(null);
  };
  const { onSettingsChange } = props;
  const transform = useCallback((next: SheetTransform) => {
    if (applying || pick) return;
    useSheetWorkspace.setState({ transform: next });
    onSettingsChange({ offsetU: next.x, offsetV: next.y, rotationDegrees: next.rotation });
  }, [applying, pick, onSettingsChange]);

  useLayoutEffect(() => {
    const { offsetU: x, offsetV: y, rotationDegrees: rotation } = props.settings;
    const active = !blocked && !!preview && (!original || !!props.editingReference);
    const marker = calibration?.value ? rasterLandmarkFraction(calibration.frame, calibration.value.sourcePoints[0]) : null;
    const visible = preview && !preview.visible ? { ...preview, visible: true } : preview;
    useSheetWorkspace.setState({
      preview: active ? visible : null, referenceId: active ? preview.id : null,
      transform: active && calibration?.value && !pick ? { x, y, rotation } : null,
      points: [pick ? pick.a ?? null : marker, pick?.b ?? null], picking: !pick || pick.b ? null : pick.a ? 'b' : 'a',
      onCancelPick: () => setPick(null), onTransform: transform,
      onPick(point) {
        if (!pick || pick.b || !calibration || !preview) return;
        if (!pick.a) { setPick({ a: point }); return; }
        const result = measureSheet(preview, calibration.frame, pick.a, point);
        if (!result) { setPick({ a: pick.a, repeated: true }); return; }
        setPick({ a: pick.a, b: point });
        setDistance(calibration.value ? String(Number(result.distance.toFixed(5))) : '');
      },
    });
  }, [blocked, original, props.editingReference, props.settings, preview, transform, calibration, pick]);

  const error = base.status === 'error' ? base.statusMessage
    : props.status === 'stale' || props.status === 'error' ? props.statusMessage : props.unavailableReason;
  return { props, error, blocked, applying, preview, onInvalid, pick, setPick, distance, setDistance,
    applyMeasurement, measured, measuredOnPlan,
    canSave: props.canApply && !blocked && !pick && !invalid.size && !error && (!original || !!props.editingReference) };
}

export type SheetRegistration = ReturnType<typeof useSheetRegistration>;

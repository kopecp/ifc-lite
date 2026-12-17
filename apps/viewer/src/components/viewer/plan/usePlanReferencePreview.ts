/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useState } from 'react';
import { useSheetWorkspace } from '@/lib/sustainability/sheet-workspace';
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import type { SheetTransform } from './plan-reference-edit';

/** Keep pointer motion smooth while the calibrated preview is computed. A
 * later field edit, closing the editor or the matching owner result supersedes it. */
export function usePlanReferencePreview() {
  const sheet = useSheetWorkspace();
  const [instant, setInstant] = useState<{ record: RegisteredAppearanceReference; transform: SheetTransform } | null>(null);
  let live = instant;
  if (instant && ((sheet.referenceId ?? sheet.preview?.id) !== instant.record.id || !sheet.preview || !sheet.transform
    || Object.keys(instant.transform).some(key => instant.transform[key as keyof SheetTransform] !== sheet.transform![key as keyof SheetTransform])
    || sheet.preview.cornersIfcWorld.every((p, i) => p.every((v, j) => Math.abs(v - instant.record.cornersIfcWorld[i][j]) < 1e-8)))) {
    live = null; setInstant(null);
  }
  return { sheet, preview: live?.record ?? sheet.preview, setInstant };
}

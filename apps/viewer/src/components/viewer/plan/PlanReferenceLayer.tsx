/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useLayoutEffect, useMemo, useRef } from 'react';
import { useViewerStore } from '@/store';
import { useProjectedReferenceImages } from '@/hooks/useReferenceImagesForDrawing';
import { appearanceAssets } from '@/lib/appearance/model-assets';
import { referenceRenderCorners } from '@/lib/appearance/reference-runtime/frame';
import type { Workplane } from '@/lib/commands/modeling/types';
import { sX, sY, type Fit } from '@/lib/rooms/plate-geometry';
import { drawReferenceImages } from '../drawing-reference-images';
import type { RegisteredAppearanceReference } from '@/lib/appearance/references/types';

// An engineering reference is frozen in space. Match its full plane to the
// storey floor to sub-millimetre accuracy, independent of the tool's offset.
const FLOOR_TOLERANCE_M = 0.0001;

function projectFloor(plane: Workplane | null, preview?: RegisteredAppearanceReference | null) {
  if (!plane || plane.spec.kind !== 'storey') return [];
  const { offset, storeyId } = plane.spec;
  const state = useViewerStore.getState();
  const records = new Map(state.appearanceReferences);
  if (preview) records.set(preview.id, preview);
  return [...records.values()].flatMap(record => {
    if (record.storey && (record.storey.modelId !== plane.modelId || record.storey.storeyId !== storeyId)) return [];
    if (!record.visible || record.opacity <= 0 || !appearanceAssets.get(record.assetId)) return [];
    const render = referenceRenderCorners(record, state);
    if (!render) return [];
    const local = render.map(p => plane.renderToLocal(p));
    if (!local.every(([x, y, z]) => Number.isFinite(x) && Number.isFinite(y)
      && Math.abs(z + offset) <= FLOOR_TOLERANCE_M)) return [];
    const point = (index: number) => ({ x: local[index][0], y: local[index][1] });
    const corners = [point(0), point(1), point(2), point(3)] as const;
    const [a, b, , d] = corners;
    const area = (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x);
    return Number.isFinite(area) && Math.abs(area) > 1e-12 ? [{ record, corners }] : [];
  });
}

export function usePlanReferences(plane: Workplane | null, preview?: RegisteredAppearanceReference | null) {
  const records = useViewerStore(s => s.appearanceReferences);
  const revision = useViewerStore(s => s.referenceRevision);
  const geometry = useViewerStore(s => s.geometryResult);
  return useMemo(() => {
    // The projection reads the current asset inventory and the renderer rebase.
    void records; void revision; void geometry;
    const projected = projectFloor(plane, preview);
    return {
      projected,
      corners: projected.flatMap(ref => ref.corners.map(p => [p.x, p.y] as const)),
      // Refit when a sheet is placed, never on a new wall or a bitmap decode.
      frameKey: JSON.stringify(projected.map(ref => ref.record.id)),
    };
  }, [plane, records, revision, geometry, preview]);
}

/** Reuse the drawing renderer for rotation, calibration and opacity. The SVG
 * above this canvas remains the sole target for selection, snapping and edits. */
export function PlanReferenceLayer({ projected, fit, size }: {
  projected: ReturnType<typeof projectFloor>;
  fit: Fit;
  size: { width: number; height: number };
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const images = useProjectedReferenceImages(projected);
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  useLayoutEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(ratio, ratio);
    drawReferenceImages(ctx, images, (x, y) => ({ x: sX(fit, x), y: sY(fit, y) }));
  }, [images, fit, size, ratio]);
  return <canvas ref={ref} data-plan-layer="references" aria-hidden="true"
    className="pointer-events-none absolute inset-0 h-full w-full"
    width={Math.round(size.width * ratio)} height={Math.round(size.height * ratio)} />;
}

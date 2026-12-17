/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useViewerStore } from '@/store';
import { placementFor } from '@/lib/model-placement/state';
import { isZeroRotation } from '@/lib/model-placement/rotation';
import { prepareAuthoredProduct } from './prepare-authored-product';

/** Image and PDF-vector annotations currently undo only the target's translation.
 * Refuse a heading before allocation rather than saving workspace coordinates
 * as if they were the rotated model's source coordinates. */
export function prepareReferenceTarget(modelId: string, signal?: AbortSignal, validateSource: () => void = () => {}) {
  const validate = () => {
    validateSource();
    if (!isZeroRotation(placementFor(useViewerStore.getState().modelPlacement, modelId).rotation)) {
      throw new Error('Saving a reference into a rotated model is not supported. Choose an unrotated model.');
    }
  };
  validate();
  return prepareAuthoredProduct(modelId, signal, validate);
}

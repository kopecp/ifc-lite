/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { PdfPageInfo } from './types';

/** Embedded PDF text, not OCR. Baselines are native, unrotated PDF coordinates;
 * font height is used only to join adjacent runs, never as a model dimension. */
export interface PdfTextSpan {
  text: string;
  start: [number, number];
  end: [number, number];
  height: number;
  breakAfter: boolean;
}
export interface PdfTextPage {
  pdfSha256: string;
  page: PdfPageInfo;
  spans: PdfTextSpan[];
}
export const PDF_TEXT_LIMITS = Object.freeze({ maxItems: 20_000, maxCharacters: 500_000, maxRunCharacters: 4096 });

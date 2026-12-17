/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { PDFPageProxy } from 'pdfjs-dist';
import type { TextContent } from 'pdfjs-dist/types/src/display/api.js';
import { pageInfo } from './raster-recipe';
import { PdfAppearanceError } from './types';
import { PDF_TEXT_LIMITS, type PdfTextPage, type PdfTextSpan } from './text-types';

/** Stream rather than collect an unbounded page. The existing worker supplies
 * its wall-clock timeout, termination and original-byte/password ownership. */
export async function decodePdfTextPage(page: PDFPageProxy, source: Uint8Array, signal?: AbortSignal): Promise<PdfTextPage> {
  signal?.throwIfAborted();
  const reader = page.streamTextContent({ includeMarkedContent: false, disableNormalization: false }).getReader();
  const spans: PdfTextSpan[] = [];
  let items = 0, characters = 0, complete = false;
  // PDF.js requires an Error cancellation reason to close its worker stream.
  const abort = () => { void reader.cancel(new PdfAppearanceError('cancelled', 'PDF text extraction cancelled.'))
    .catch(error => console.warn('[PDF text] Cancellation cleanup failed:', error)); };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    while (true) {
      signal?.throwIfAborted();
      const read = await reader.read();
      signal?.throwIfAborted();
      if (read.done) { complete = true; break; }
      const chunk = read.value as TextContent;
      for (const item of chunk.items) {
        if (++items > PDF_TEXT_LIMITS.maxItems) throw new PdfAppearanceError('budget', 'This PDF page has too many text items for label evidence.');
        if (!('str' in item)) continue;
        characters += item.str.length;
        if (characters > PDF_TEXT_LIMITS.maxCharacters || item.str.length > PDF_TEXT_LIMITS.maxRunCharacters) {
          throw new PdfAppearanceError('budget', 'This PDF page exceeds the text extraction budget.');
        }
        if (!item.str.trim()) {
          if (item.hasEOL && spans.length) spans[spans.length - 1].breakAfter = true;
          continue;
        }
        // Vertical writing is not a horizontal baseline rotated on the page.
        // Do not guess its advances; Polish plan labels use horizontal writing.
        if (item.dir === 'ttb') continue;
        const matrix: unknown[] = item.transform;
        if (matrix.length !== 6 || !matrix.every((value): value is number => typeof value === 'number' && Number.isFinite(value))
          || !Number.isFinite(item.width) || !Number.isFinite(item.height)) {
          throw new PdfAppearanceError('invalid-pdf', 'A PDF text label has an invalid coordinate frame.');
        }
        const [a, b, , , x, y] = matrix;
        const scale = Math.hypot(a, b);
        if (scale === 0 || item.width <= 0 || item.height <= 0) continue;
        const end: [number, number] = [x + a / scale * item.width, y + b / scale * item.width];
        if (!end.every(Number.isFinite)) throw new PdfAppearanceError('invalid-pdf', 'A PDF text baseline exceeds numeric range.');
        spans.push({ text: item.str, start: [x, y], end, height: item.height, breakAfter: item.hasEOL });
      }
    }
    const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(source));
    signal?.throwIfAborted();
    return { pdfSha256: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join(''), page: pageInfo(page), spans };
  } finally {
    signal?.removeEventListener('abort', abort);
    if (!complete) {
      try { await reader.cancel(new Error('PDF text extraction stopped before the end of the page.')); }
      catch (error) { console.warn('[PDF text] Reader cleanup failed:', error); }
    }
    reader.releaseLock();
  }
}

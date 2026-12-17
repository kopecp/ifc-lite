/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/** Only explicit OCR / AI / energy commands can send data to the local companion. */
export async function requestAnalysis<T>(route: string, body: string | ArrayBuffer, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  const response = await fetch('http://127.0.0.1:8766/v1/' + route, {
    method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': typeof body === 'string' ? 'application/json' : 'application/octet-stream',
      'X-IFC-Lite-Analysis': '1' },
    body, signal,
  }).catch((error: unknown) => {
    signal.throwIfAborted();
    throw new Error('Local analysis unavailable. Run .\\scripts\\local-viewer.ps1 -Mode analysis on this computer. ' +
      (error instanceof Error ? error.message : String(error)));
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Local analysis failed.');
  return result;
}

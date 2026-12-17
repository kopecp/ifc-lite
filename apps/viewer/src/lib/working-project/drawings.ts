/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useViewerStore } from '@/store';
import { appearanceAssets } from '@/lib/appearance/model-assets';
import { findPdfDocument, registerPdfDocument, removePdfDocument } from '@/lib/appearance/pdf/documents';
import { PdfAppearanceSource } from '@/lib/appearance/pdf/source-document';
import { ownReference, MAX_REFERENCES, type RegisteredAppearanceReference } from '@/lib/appearance/references/types';
import { referenceFrameStatus } from '@/lib/appearance/reference-runtime/frame';
import { placementFrameKey } from '@/lib/model-placement/persistence';
import { exportDraft, importDraft, validateDraft, clearDraft, draftRollback, ChangedDrawingDraft, type ReviewDraft } from '@/lib/sustainability/review-drafts';
import { restoredSheetStoreys } from '@/lib/sustainability/sheet-levels';

interface Drawing { reference: RegisteredAppearanceReference; image: string; pdf?: string; name: string; draft?: ReviewDraft }
interface SavedDrawings { version: 1; drawings: Drawing[]; warnings: string[] }
const MAX_BYTES = 512 * 1024 * 1024, MAX_PDF_BYTES = 64 * 1024 * 1024;
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const basename = (value: string) => Array.from(value.split(/[\\/]/u).at(-1)!).filter(char => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127).join('').slice(0, 160) || 'Drawing';
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid project drawings.');
  return value as Record<string, unknown>;
}
function parse(data: unknown): SavedDrawings {
  const v = record(data);
  if (v.version !== 1 || !Array.isArray(v.drawings) || v.drawings.length > MAX_REFERENCES) throw new Error('Unsupported or oversized project drawings.');
  const ids = new Set<string>();
  const drawings = v.drawings.map((item: unknown) => {
    const row = record(item), reference = ownReference(row.reference);
    if (ids.has(reference.id)) throw new Error('Duplicate project drawing identifier.');
    ids.add(reference.id);
    if (!hash(row.image) || row.image !== reference.assetId || (row.pdf !== undefined && (!hash(row.pdf) || row.pdf !== reference.pdf?.documentSha256)))
      throw new Error('Project drawing content hashes do not match their source.');
    if (typeof row.name !== 'string' || row.name.length > 160 || basename(row.name) !== row.name) throw new Error('Invalid project drawing name.');
    const draft = row.draft === undefined ? undefined : validateDraft(reference, row.draft);
    return { reference, image: row.image, name: row.name, ...(row.pdf === undefined ? {} : { pdf: row.pdf }), ...(draft ? { draft } : {}) };
  });
  if (!Array.isArray(v.warnings) || v.warnings.length > 2 * MAX_REFERENCES || v.warnings.some(w => typeof w !== 'string' || w.length > 500)) throw new Error('Invalid project drawing warnings.');
  return { version: 1, drawings, warnings: v.warnings as string[] };
}
async function digest(blob: Blob): Promise<string> {
  const bytes = await blob.arrayBuffer();
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
}

/** Content-addressed blobs only; no URLs, credentials or filesystem paths.
 * PDF passwords never leave PdfAppearanceSource. Encrypted sources are omitted
 * with an explicit warning; the already placed image remains in the project. */
export async function saveDrawings(put: (blob: Blob) => Promise<string>): Promise<unknown> {
  const state = useViewerStore.getState(), snapshot = state.appearanceReferences;
  const result: SavedDrawings = { version: 1, drawings: [], warnings: [] }, stored = new Set<string>();
  const read = (reference: RegisteredAppearanceReference, warn = false) => {
    try { return exportDraft(reference); }
    catch (error) {
      if (!(error instanceof ChangedDrawingDraft)) throw error;
      if (warn) result.warnings.push('A wall review was omitted from the project. ' + error.message);
      return undefined;
    }
  };
  const drafts = new Map([...snapshot.values()].map(reference => [reference.id, read(reference, true)]));
  let bytes = 0;
  async function store(blob: Blob, expected: string) {
    if (stored.has(expected)) return;
    bytes += blob.size; if (bytes > MAX_BYTES) throw new Error('Project drawing assets exceed 512 MiB.');
    const saved = await put(blob);
    if (saved !== expected) throw new Error('The saved drawing blob has an unexpected SHA-256 digest.');
    stored.add(expected);
  }
  for (const reference of snapshot.values()) {
    const asset = appearanceAssets.get(reference.assetId);
    if (!asset) throw new Error('A placed drawing image is missing. Relink it before saving the project.');
    const name = basename(state.appearanceSources.find(source => source.id === reference.sourceId)?.name ?? 'Drawing');
    await store(new Blob([appearanceAssets.encoded(asset.id)], { type: asset.mimeType }), asset.id);
    const drawing: Drawing = { reference: ownReference(reference), image: asset.id, name, draft: drafts.get(reference.id) };
    if (reference.pdf) {
      const source = findPdfDocument(reference.pdf.documentSha256)?.document;
      if (source && !source.passwordProtected) {
        await store(new Blob([source.originalBytes()], { type: 'application/pdf' }), source.id); drawing.pdf = source.id;
      } else result.warnings.push(source ? `${name}: password-protected PDF omitted. The placed image is saved; reopen the original and enter its password for text or vectors.`
        : `${name}: original PDF unavailable. The placed image and calibration are saved.`);
    }
    result.drawings.push(drawing);
  }
  if (useViewerStore.getState().appearanceReferences !== snapshot) throw new Error('Drawing references changed during project save. Save again.');
  for (const reference of snapshot.values()) if (JSON.stringify(read(reference)) !== JSON.stringify(drafts.get(reference.id)))
    throw new Error('Wall review changed during project save. Save again.');
  return result;
}

/** Call only after canonical model load and placement restoration. Assets are
 * verified and staged before publishing registrations; no IFC is created. */
export async function restoreDrawings(data: unknown, get: (hash: string) => Promise<Blob>): Promise<void> {
  const saved = parse(data), state = useViewerStore.getState();
  if (state.collabRoomId) throw new Error('Open the working project outside a collaboration room before restoring its drawings.');
  for (const item of saved.drawings) if (referenceFrameStatus(item.reference, state) !== 'ready') throw new Error('Project drawing coordinates do not match the loaded model frame.');
  const owner = { kind: 'draft' as const, id: 'project-drawings:' + crypto.randomUUID() }, documents: string[] = [];
  const blobs = new Map<string, Blob>(), rollback: Array<() => void> = [];
  let total = 0, published = false;
  async function load(id: string): Promise<Blob> {
    const existing = blobs.get(id); if (existing) return existing;
    const blob = await get(id);
    if (!blob.size || blob.size > MAX_PDF_BYTES || (total += blob.size) > MAX_BYTES) throw new Error('Project drawing blob exceeds its size budget.');
    if (await digest(blob) !== id) throw new Error('Project drawing blob is corrupt: SHA-256 mismatch.');
    blobs.set(id, blob); return blob;
  }
  try {
    for (const item of saved.drawings) {
      const blob = await load(item.image), asset = await appearanceAssets.add(new Uint8Array(await blob.arrayBuffer()), { owner });
      if (asset.id !== item.image) throw new Error('The restored drawing image has a different digest.');
      if (item.reference.calibration && (asset.width !== item.reference.calibration.rasterSize[0] || asset.height !== item.reference.calibration.rasterSize[1]))
        throw new Error('The restored image dimensions do not match its saved calibration.');
      if (item.pdf && !findPdfDocument(item.pdf)) {
        const pdf = await load(item.pdf);
        const document = await PdfAppearanceSource.open(new File([pdf], item.name + '.pdf', { type: 'application/pdf' }), appearanceAssets);
        documents.push(registerPdfDocument(document));
      }
    }
    const live = useViewerStore.getState();
    // Remeshing a restored overlay can republish the models map while PDF.js
    // opens a sheet. Compare the IFC sources themselves, including reloaded
    // stores with the same model ID. RTC shifts alone preserve world corners.
    const changed = live.models.size !== state.models.size || [...state.models].some(([id, model]) => {
      const current = live.models.get(id);
      return !current || current.sourceFile !== model.sourceFile || current.ifcDataStore !== model.ifcDataStore;
    });
    if (changed || live.collabRoomId || live.appearanceReferences !== state.appearanceReferences
      || saved.drawings.some(item => referenceFrameStatus(item.reference, live) !== 'ready'))
      throw new Error('The workspace changed while project drawings were loading.');
    const frameKey = placementFrameKey(live);
    // Validate storage before publishing the reference set; roll it back if the
    // existing locked-registration guard rejects the import.
    for (const item of saved.drawings) {
      rollback.push(draftRollback(item.reference));
      if (item.draft) importDraft(item.reference, item.draft); else clearDraft(item.reference);
    }
    const references = restoredSheetStoreys(live, saved.drawings.map(item => ({ ...item.reference, frameKey })));
    live.importAppearanceReferences(JSON.stringify({ version: 1, units: 'm', axes: 'engineering-z-up', frameKey, references }));
    published = true;
    // Source labels are image metadata only. PDF originals are held by the
    // canonical live-reference leases, not by an extra permanent owner.
    for (const item of saved.drawings) if (!useViewerStore.getState().appearanceSources.some(source => source.id === item.reference.sourceId)) {
      const asset = appearanceAssets.get(item.image)!;
      appearanceAssets.retain(asset.id, { kind: 'source', id: `appearance:${item.reference.sourceId}` });
      useViewerStore.getState().addAppearanceSource({ id: item.reference.sourceId, assetId: asset.id, name: item.name,
        width: asset.width, height: asset.height });
    }
  } catch (error) {
    if (!published) for (const restore of rollback) {
      try { restore(); }
      catch (restoreError) { console.warn('[Working project] Could not restore the previous review draft', restoreError); }
    }
    throw error;
  } finally {
    for (const key of documents) removePdfDocument(key);
    appearanceAssets.releaseOwner(owner);
  }
}

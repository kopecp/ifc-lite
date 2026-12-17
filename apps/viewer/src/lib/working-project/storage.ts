/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/** Immutable binary objects and JSON revisions. Only small pointer files change. */
import { zipSync, unzipSync, type Zippable } from 'fflate';

const MiB = 1024 * 1024;
const MAX_ARCHIVE = 384 * MiB;
const HEAD = 'project.ifclite.json';
const PREVIOUS = 'previous.ifclite.json';
export const isHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const jsonBlob = (value: unknown) => new Blob([JSON.stringify(value)], { type: 'application/json' });
export async function digest(file: Blob) {
  if (file.size > 1024 * MiB) throw new Error('Each project asset must fit within 1 GiB.');
  const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(bytes)].map(n => n.toString(16).padStart(2, '0')).join('');
}

export interface Files {
  read(path: string): Promise<Blob | undefined>;
  write(path: string, data: Blob): Promise<void>;
}
export class Folder implements Files {
  constructor(readonly root: FileSystemDirectoryHandle) {}
  private async handle(path: string, create: boolean) {
    const [first, second] = path.split('/');
    const parent = second ? await this.root.getDirectoryHandle(first, { create }) : this.root;
    return parent.getFileHandle(second ?? first, { create });
  }
  async read(path: string) {
    try { return await (await this.handle(path, false)).getFile(); }
    catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') return undefined;
      throw error;
    }
  }
  async write(path: string, data: Blob) {
    const output = await (await this.handle(path, true)).createWritable();
    await data.stream().pipeTo(output);
  }
}

export class Archive implements Files {
  private objects = new Map<string, Blob>();
  private total = 0;
  async read(path: string) { return this.objects.get(path); }
  async write(path: string, data: Blob) {
    this.total += data.size - (this.objects.get(path)?.size ?? 0);
    if (this.total > MAX_ARCHIVE - MiB) throw new Error('Project exceeds the portable copy limit. Save a folder instead.');
    this.objects.set(path, data);
  }
  async zip() {
    const files: Zippable = {};
    for (const [path, data] of this.objects) files[path] = new Uint8Array(await data.arrayBuffer());
    return new Blob([zipSync(files, { level: 0 }).slice()], { type: 'application/zip' });
  }
  static async open(file: Blob) {
    if (file.size > MAX_ARCHIVE) throw new Error('Portable project exceeds 384 MiB.');
    const archive = new Archive(), seen = new Set<string>();
    let total = 0;
    const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter(entry) {
      const { name, compression, size, originalSize } = entry;
      total += originalSize;
      if (compression !== 0 || size !== originalSize || total > MAX_ARCHIVE || seen.size > 2000 || seen.has(name)
        || (name !== HEAD && name !== PREVIOUS && !/^(?:objects|revisions)\/[a-f0-9]{64}$/.test(name))) {
        throw new Error('Invalid portable project entries. Open an unmodified IFC Lite project archive.');
      }
      seen.add(name);
      return true;
    } });
    for (const [name, bytes] of Object.entries(entries)) await archive.write(name, new Blob([bytes.slice()]));
    return archive;
  }
}

export class Repository {
  private verified = new Set<string>();
  constructor(readonly files: Files) {}
  async head(previous = false): Promise<string | null> {
    const file = await this.files.read(previous ? PREVIOUS : HEAD);
    if (!file) return null;
    if (file.size > 2048) throw new Error('Invalid project pointer.');
    const header = JSON.parse(await file.text());
    if (header.format !== 'ifclite-project' || header.version !== 1 || !isHash(header.current)) throw new Error('Unsupported project version.');
    return header.current;
  }
  async get(hash: string, directory = 'objects') {
    if (!isHash(hash)) throw new Error('Invalid project object identifier.');
    const blob = await this.files.read(directory + '/' + hash);
    if (!blob || await digest(blob) !== hash) throw new Error('Missing or damaged project object ' + hash.slice(0, 12));
    return blob;
  }
  async put(blob: Blob, directory = 'objects') {
    const hash = await digest(blob), path = directory + '/' + hash;
    if (this.verified.has(path)) return hash;
    if (!await this.files.read(path)) await this.files.write(path, blob);
    await this.get(hash, directory);
    this.verified.add(path);
    return hash;
  }
  async revision(hash: string) {
    const data = await this.get(hash, 'revisions');
    if (data.size > 16 * MiB) throw new Error('Project manifest exceeds 16 MiB.');
    return JSON.parse(await data.text());
  }
  async publish(project: unknown, parent: string | null) {
    const data = jsonBlob(project);
    if (data.size > 16 * MiB) throw new Error('Project manifest exceeds 16 MiB.');
    const current = await this.put(data, 'revisions');
    const pointer = (id: string) => jsonBlob({ format: 'ifclite-project', version: 1, current: id });
    const commit = async () => {
      if (await this.head() !== parent) throw new Error('Another revision is present. Use Save as in a fresh folder.');
      if (parent) await this.files.write(PREVIOUS, pointer(parent));
      await this.files.write(HEAD, pointer(current));
      if (await this.head() !== current) throw new Error('Could not verify the saved project.');
      return current;
    };
    return globalThis.navigator?.locks ? navigator.locks.request('ifclite-project-publish', commit) : commit();
  }
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useState } from 'react';
import { useTranslation } from '@/i18n';
import { useViewerStore } from '@/store';
import { DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { useDialogs } from '@/components/ui/confirm-dialog';
import { downloadBlob } from '@/lib/export/download';
import { currentProject, openProject, relink, saveProject, type Loader, type ProjectModel } from '@/lib/working-project/project';
import { Archive, Folder, Repository } from '@/lib/working-project/storage';

interface Picker { showDirectoryPicker?(options: { mode: 'readwrite' }): Promise<FileSystemDirectoryHandle> }
const picker: Picker = window as Window & Picker;
const folder = async () => new Repository(new Folder(await picker.showDirectoryPicker!({ mode: 'readwrite' })));

export default function ProjectDialog({ load, onClose }: { load: Loader; onClose: () => void }) {
  const { t } = useTranslation();
  const { confirmDialog } = useDialogs();
  const models = useViewerStore(s => s.models);
  const drawings = useViewerStore(s => s.appearanceReferences.size);
  const blocked = useViewerStore(s => Boolean(s.collabRoomId || s.loading));
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const entries = [...models.values()], project = currentProject();
  const missing = project?.missing ?? [];
  const save = async (as: boolean) => {
    const repo = !as && project?.repo?.files instanceof Folder ? project.repo : await folder();
    const warning = await saveProject(repo);
    toast.success(t('project.saved'));
    if (warning) setError(warning);
  };
  const open = async (file?: File, previous = false) => {
    const repo = file ? new Repository(await Archive.open(file)) : await folder();
    if (models.size && !await confirmDialog({ description: t('project.replace'), destructive: true })) return;
    const pending = await openProject(repo, load, previous);
    toast.success(t('project.loaded'));
    if (!pending.length) onClose();
  };
  const portable = async () => {
    const archive = new Archive();
    const warning = await saveProject(new Repository(archive), true);
    downloadBlob(await archive.zip(), 'project.ifclite.zip');
    if (warning) setError(warning);
  };
  function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError('');
    void action().catch((e: unknown) => {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      const message = e instanceof Error ? e.message : String(e);
      console.error('[Working project]', e);
      // Loading the primary IFC can unmount the File tab before a later step fails.
      toast.error(message);
      setError(message);
    }).finally(() => setBusy(false));
  }
  function changeAccess(id: string, value: string) {
    const state = useViewerStore.getState(), view = state.mutationViews.get(id);
    if (value !== 'owned' && (view?.getMutationCount() || view?.getModifiedEntityCount() || view?.getNewEntities().length)) {
      setError(t('project.edited')); return;
    }
    if (state.session?.modelId === id && value !== 'owned') state.exitModelWorkspace();
    state.updateModel(id, { projectAccess: value === 'linked' || value === 'copy' ? value : undefined });
    setError('');
  }
  function input(label: string, item?: ProjectModel, replace = false) {
    return <label className="relative inline-flex h-8 cursor-pointer items-center rounded border px-3 text-xs hover:bg-accent focus-within:ring-2">
      {label}<input type="file" className="absolute inset-0 w-full cursor-pointer opacity-0" aria-label={label}
        accept={item ? '.ifc,.ifczip' : '.zip'} onChange={event => {
          const file = event.target.files?.[0]; event.target.value = '';
          if (file) run(() => item ? relink(item, file, load, replace) : open(file));
        }} />
    </label>;
  }
  return <DialogContent className="max-h-[90dvh] overflow-auto sm:max-w-2xl">
    <DialogHeader><DialogTitle>{t('project.title')}</DialogTitle>
      <DialogDescription>{t('project.description')}</DialogDescription></DialogHeader>
    <fieldset disabled={busy || blocked} className="min-w-0 space-y-4 text-sm">
      {picker.showDirectoryPicker && <section>
        <h3 className="mb-2 font-semibold">{t('project.folder')}</h3>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => run(() => save(false))} disabled={!entries.length}>{t('project.save')}</Button>
          <Button size="sm" variant="outline" onClick={() => run(() => save(true))} disabled={!entries.length}>{t('project.saveAs')}</Button>
          <Button size="sm" variant="outline" onClick={() => run(() => open())}>{t('project.open')}</Button>
          <Button size="sm" variant="ghost" onClick={() => run(() => open(undefined, true))}>{t('project.recover')}</Button>
        </div>
      </section>}
      <section>
        <h3 className="mb-2 font-semibold">{t('project.portable')}</h3>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => run(portable)} disabled={!entries.length}>{t('project.archive')}</Button>
          {input(t('project.import'))}
        </div>
      </section>
      {!!entries.length && <section>
        <h3 className="font-semibold">{t('project.contents')}</h3>
        <p className="my-1 text-xs text-muted-foreground">{t('project.estimate', { n: entries.length, plans: drawings,
          size: (entries.reduce((sum, m) => sum + (m.sourceFile?.size ?? 0), 0) / 1048576).toFixed(1) })}</p>
        {entries.map((model, i) => <label key={model.id} className="flex items-center justify-between gap-3 border-b py-2">
          <span className="truncate">{model.name}</span>
          <select className="h-8 rounded border bg-background px-2 text-xs" disabled={!i} value={model.projectAccess ?? 'owned'}
            onChange={event => changeAccess(model.id, event.target.value)}>
            <option value="owned">{t('project.owned')}</option><option value="linked">{t('project.linked')}</option>
            <option value="copy">{t('project.copy')}</option>
          </select>
        </label>)}
      </section>}
      {!!missing.length && <section>
        <h3 className="mb-2 font-semibold">{t('project.missing')}</h3>
        {missing.map(item => <div key={item.id} className="flex items-center gap-2 py-1">
          <span className="flex-1 truncate">{item.filename} · {item.source.slice(0, 10)}</span>
          {input(t('project.relink'), item)}{input(t('project.update'), item, true)}
        </div>)}
      </section>}
      <p className="text-xs text-muted-foreground">{t('project.hint')}</p>
    </fieldset>
    {busy && <output>{t('project.busy')}</output>}
    {blocked && !busy && <p>{t('project.pending')}</p>}
    {error && <p role="alert" className="break-words text-sm text-destructive">{error}</p>}
  </DialogContent>;
}

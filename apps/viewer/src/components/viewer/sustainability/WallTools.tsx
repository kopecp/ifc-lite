/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { Button } from '@/components/ui/button';
import { useTranslation } from '@/i18n';
import type { Tool } from '@/lib/sustainability/review-editing';
import type { ReviewSettings } from '@/lib/sustainability/review-drafts';

interface Props {
  tool: Tool; onTool: (tool: Tool) => void; settings: ReviewSettings; onSettings: (settings: Partial<ReviewSettings>) => void;
  selected: number; undo: boolean; redo: boolean; onUndo: () => void; onRedo: () => void; onDelete: () => void;
  onMerge: (faces: boolean) => void; onSplit: () => void;
}
export function WallTools(p: Props) {
  const { t } = useTranslation();
  return <div className="flex flex-wrap items-center gap-1 rounded border bg-muted/40 p-2" role="toolbar" aria-label={t('wallReview.tools')}>
    {(['select', 'draw', 'measure', 'split', 'pan'] as const).map(tool => <Button key={tool} size="sm" variant={p.tool === tool ? 'default' : 'outline'}
      aria-pressed={p.tool === tool} onClick={() => p.onTool(tool)}>{t(`wallReview.tool.${tool}`)}</Button>)}
    <Button size="sm" variant="outline" disabled={!p.undo} onClick={p.onUndo}>{t('wallReview.undo')}</Button>
    <Button size="sm" variant="outline" disabled={!p.redo} onClick={p.onRedo}>{t('wallReview.redo')}</Button>
    <Button size="sm" variant="outline" disabled={!p.selected} onClick={p.onDelete}>{t('wallReview.delete')}</Button>
    <label className="flex items-center gap-1 px-2">{t('wallReview.newWidth')}<input className="h-7 w-16 rounded border bg-background px-1" type="number" required min={1} max={2000} step={1}
      value={Math.round(p.settings.thickness * 100)} onChange={event => { if (event.target.validity.valid) p.onSettings({ thickness: Math.round(event.target.valueAsNumber) / 100 }); }} /></label>
    {(['snap', 'ortho'] as const).map(key => <label key={key} className="flex items-center gap-1 px-1"><input type="checkbox"
      checked={p.settings[key]} onChange={event => p.onSettings({ [key]: event.target.checked })} />{t(`wallReview.${key}`)}</label>)}
    <details className="w-full"><summary className="cursor-pointer text-muted-foreground">{t('wallReview.advanced')}</summary><div className="mt-2 flex flex-wrap items-center gap-1">
    <Button size="sm" variant="outline" disabled={!p.selected} onClick={p.onSplit}>{t('wallReview.splitHalf')}</Button>
    <Button size="sm" variant="outline" disabled={p.selected < 2} onClick={() => p.onMerge(false)}>{t('wallReview.merge')}</Button>
    <Button size="sm" variant="outline" disabled={p.selected !== 2} onClick={() => p.onMerge(true)}>{t('wallReview.mergeFaces')}</Button>
    {(['layered', 'showText'] as const).map(key => <label key={key} className="flex items-center gap-1 px-1"><input type="checkbox"
      checked={p.settings[key]} onChange={event => p.onSettings({ [key]: event.target.checked })} />{t(`wallReview.${key}`)}</label>)}
    <label className="flex items-center gap-1">{t('wallReview.tolerance')}<input className="h-7 w-14 rounded border bg-background px-1" type="number" required min={0.1} max={1000} step="any"
      value={Math.round(p.settings.tolerance * 10000) / 100} onChange={event => { if (event.target.validity.valid) p.onSettings({ tolerance: event.target.valueAsNumber / 100 }); }} /></label>
    </div></details>
  </div>;
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { ReactNode, Ref } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTranslation } from '@/i18n';
import { closeEngineeringPane } from '@/lib/sustainability/engineering-pane';

interface Props {
  title: string;
  description: string;
  preview?: boolean;
  children: ReactNode;
  hostRef?: Ref<HTMLElement>;
  busy?: boolean;
}
export function EngineeringPane({ title, description, preview, children, hostRef, busy }: Props) {
  const { t } = useTranslation();
  return <section ref={hostRef} aria-label={title} data-engineering-pane
    data-engineering-preview={preview || undefined}
    className={preview
      ? 'absolute inset-0 z-10 flex min-h-0 flex-col overflow-hidden bg-background text-xs'
      : 'flex h-full w-[min(22rem,55%)] min-w-0 shrink-0 flex-col border-l bg-background text-xs'}>
    <header className="flex shrink-0 items-center gap-2 border-b bg-muted/40 px-3 py-1">
      <span className="h-4 w-1 rounded-full bg-primary" />
      <h2 className="min-w-0 flex-1 truncate font-semibold">{title}</h2>
      <Button aria-label={t('common.close')} title={t('common.close')} variant="ghost" size="icon"
        className="size-7" disabled={busy} onClick={closeEngineeringPane}><X className="size-4" /></Button>
    </header>
    {preview ? children : <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
      <p className="leading-relaxed text-muted-foreground">{description}</p>
      {children}
    </div>}
  </section>;
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { Help } from '@/icons';
import { useTranslation, type TranslationKey } from '@/i18n';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { RibbonCommandSmallButton } from '../command-button';

const STEPS: Record<'sustainability' | 'cfd', readonly TranslationKey[]> = {
  sustainability: ['engineering.sustainability.project', 'engineering.sustainability.pdf', 'engineering.sustainability.saveReference', 'engineering.sustainability.model', 'engineering.sustainability.export'],
  cfd: ['engineering.cfd.guidance', 'engineering.cfd.next'],
};

export function EngineeringGuide({ kind }: { kind: 'sustainability' | 'cfd' }) {
  const { t } = useTranslation();
  return <Dialog>
    <DialogTrigger asChild>
      <RibbonCommandSmallButton commandId={kind === 'sustainability' ? 'sustainability:workflow' : 'cfd:workflow'} icon={Help} triggerOnly />
    </DialogTrigger>
    <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{t(`engineering.${kind}.title`)}</DialogTitle>
        <DialogDescription>{t(`engineering.${kind}.description`)}</DialogDescription>
      </DialogHeader>
      {kind === 'cfd' && <p className="text-sm font-medium">{t('engineering.cfd.status')}</p>}
      <ol className="list-decimal space-y-3 pl-5 text-sm">{STEPS[kind].map(key => <li key={key}>{t(key)}</li>)}</ol>
      {kind === 'sustainability' && <div className="space-y-2 border-t pt-3 text-xs text-muted-foreground">
        <p>{t('engineering.sustainability.recognition')}</p>
        <p>{t('engineering.sustainability.collaboration')}</p>
      </div>}
    </DialogContent>
  </Dialog>;
}

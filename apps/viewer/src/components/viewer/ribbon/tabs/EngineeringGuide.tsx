/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { Help } from '@/icons';
import { useTranslation, type TranslationKey } from '@/i18n';
import { toggleEngineeringPane, useEngineeringPane } from '@/lib/sustainability/engineering-pane';
import { EngineeringPane } from '../../engineering/EngineeringPane';
import { RibbonCommandSmallButton } from '../command-button';

const STEPS: Record<'sustainability' | 'cfd', readonly TranslationKey[]> = {
  sustainability: ['engineering.sustainability.project', 'engineering.sustainability.pdf', 'engineering.sustainability.saveReference', 'engineering.sustainability.model', 'engineering.sustainability.export'],
  cfd: ['engineering.cfd.guidance', 'engineering.cfd.next'],
};

export function EngineeringGuide({ kind }: { kind: 'sustainability' | 'cfd' }) {
  const active = useEngineeringPane(s => s.pane?.kind === 'guide' && s.pane.topic === kind);
  return <RibbonCommandSmallButton commandId={kind === 'sustainability' ? 'sustainability:workflow' : 'cfd:workflow'}
    icon={Help} aria-pressed={active} commandContext={{ contextAction: () => toggleEngineeringPane({ kind: 'guide', topic: kind }) }} />;
}

export function EngineeringInstructions({ kind }: { kind: 'sustainability' | 'cfd' }) {
  const { t } = useTranslation();
  return <EngineeringPane title={t(`engineering.${kind}.title`)} description={t(`engineering.${kind}.description`)}>
      {kind === 'cfd' && <p className="text-sm font-medium">{t('engineering.cfd.status')}</p>}
      <ol className="list-decimal space-y-3 pl-5 text-sm">{STEPS[kind].map(key => <li key={key}>{t(key)}</li>)}</ol>
      {kind === 'sustainability' && <div className="space-y-2 border-t pt-3 text-xs text-muted-foreground">
        <p>{t('engineering.sustainability.recognition')}</p>
        <p>{t('engineering.sustainability.collaboration')}</p>
      </div>}
  </EngineeringPane>;
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { FileImage, HelpCircle, Layers, ScanLine } from 'lucide-react';
import { toast } from '@/components/ui/toast';
import type { SurfaceCommandDefinition } from './surface-command-types';

function openWorkspace(action: 'openSustainabilityLevels' | 'openStoreyPdfReference'): void {
  void import('@/lib/sustainability/workspace').then(module => module[action]()).catch((error: unknown) => {
    console.error('[Sustainability] Workspace action failed', error);
    toast.error(error instanceof Error ? error.message : String(error));
  });
}

export const ENGINEERING_SURFACE_COMMANDS = [
  {
    id: 'file:working-project', labelKey: 'project.title', keywords: 'open save project folder zip references',
    category: 'Tools', icon: Layers, surfaces: ['ribbon'], enabled: () => true,
    run: c => c.contextAction?.(),
  },
  {
    id: 'model:levels', labelKey: 'engineering.levels', keywords: 'sustainability levels storeys elevation floor height',
    category: 'Tools', icon: Layers, surfaces: ['palette', 'ribbon'], enabled: s => s.canEditInSession,
    run: () => openWorkspace('openSustainabilityLevels'),
  },
  {
    id: 'model:pdf-reference', labelKey: 'engineering.pdf', keywords: 'sustainability pdf plan reference calibrate active level floor',
    category: 'Tools', icon: FileImage, surfaces: ['palette', 'ribbon'], enabled: s => s.canEditInSession,
    run: () => openWorkspace('openStoreyPdfReference'),
  },
  {
    id: 'model:detect-walls', labelKey: 'engineering.detectWalls', keywords: 'sustainability detect walls plan scan pdf',
    category: 'Tools', icon: ScanLine, surfaces: ['ribbon'], enabled: s => s.canEditInSession,
    run: c => c.contextAction?.(),
  },
  {
    id: 'sustainability:analytical', labelKey: 'engineering.analytical', keywords: 'analytical energy zones gbXML HBJSON DesignBuilder',
    category: 'Tools', icon: Layers, surfaces: ['ribbon'], enabled: () => true,
    run: c => c.contextAction?.(),
  },
  {
    id: 'sustainability:workflow', labelKey: 'engineering.workflow', keywords: 'sustainability workflow help',
    category: 'Learn', icon: HelpCircle, surfaces: ['ribbon'], enabled: () => true,
    run: c => c.contextAction?.(),
  },
  {
    id: 'cfd:shell', labelKey: 'engineering.cfd.shell', keywords: 'cfd external shell envelope STL',
    category: 'Tools', icon: Layers, surfaces: ['ribbon'], enabled: () => true,
    run: c => c.contextAction?.(),
  },
  {
    id: 'cfd:workflow', labelKey: 'engineering.workflow', keywords: 'cfd workflow help',
    category: 'Learn', icon: HelpCircle, surfaces: ['ribbon'], enabled: () => true,
    run: c => c.contextAction?.(),
  },
] as const satisfies readonly SurfaceCommandDefinition[];

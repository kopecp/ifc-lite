/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { Suspense, useLayoutEffect, type ReactNode } from 'react';
import { useViewerStore } from '@/store';
import { closeWallReview, useWallReviewWorkspace } from '@/lib/sustainability/wall-review-workspace';
import { lazyChunk } from '@/lib/lazy-chunk';
import { closeEngineeringPane, useEngineeringPane } from '@/lib/sustainability/engineering-pane';
import { EngineeringInstructions } from '../ribbon/tabs/EngineeringGuide';

const ProjectPane = lazyChunk(() => import('../working-project/ProjectPane'));
const AnalyticalPane = lazyChunk(() => import('../sustainability/analytical/AnalyticalPane'));
const ShellPane = lazyChunk(() => import('../cfd/ShellPane'));

/** Beside the live viewport while choosing inputs. A built preview occupies
 * that same slot, keeping the model and its current camera mounted underneath. */
export function EngineeringWorkspace({ children }: { children: ReactNode }) {
  const pane = useEngineeringPane(state => state.pane);
  const reviewing = useWallReviewWorkspace(s => s.open);
  const modeling = useViewerStore(s => s.workspaceMode === 'model');
  const sheets = pane?.kind === 'sheets';
  // Level drawings are a Model inspector target, just like Levels. The dock
  // owns their width, close and switch behaviour. Never open a second panel.
  const inspecting = useViewerStore(s => s.sidebarActivePanel === 'model' && s.sidebarMode === 'expanded'
    && !s.session?.activeCommandId && !s.storeyManagerOpen);
  useLayoutEffect(() => {
    if (sheets && (!modeling || !inspecting)) closeEngineeringPane();
  }, [sheets, modeling, inspecting]);
  const showing = (reviewing && modeling) || (!!pane && !sheets);
  useLayoutEffect(() => { if (reviewing && !modeling) closeWallReview(); }, [reviewing, modeling]);
  useLayoutEffect(() => {
    // Replace the previous inspector. The activity rail remains available, so
    // opening another panel while comparing geometries is still possible.
    const state = useViewerStore.getState();
    if (!showing || state.sidebarMode !== 'expanded') return;
    state.setSidebarMode('collapsed');
    return () => {
      const current = useViewerStore.getState();
      if (current.sidebarMode === 'collapsed') current.setSidebarMode('expanded');
    };
  }, [showing]);
  return <div data-floating-snap-bounds className="group/engineering relative flex h-full w-full overflow-hidden">
    <div data-model-surface className="relative flex min-w-0 flex-1 group-has-[[data-engineering-preview]]/engineering:invisible">
      {children}
    </div>
    {pane && !sheets && <Suspense fallback={null}>
      {pane.kind === 'project' && <ProjectPane load={pane.load} onClose={closeEngineeringPane} />}
      {pane.kind === 'analytical' && <AnalyticalPane onClose={closeEngineeringPane} />}
      {pane.kind === 'cfd' && <ShellPane onClose={closeEngineeringPane} />}
      {pane.kind === 'guide' && <EngineeringInstructions kind={pane.topic} />}
    </Suspense>}
  </div>;
}

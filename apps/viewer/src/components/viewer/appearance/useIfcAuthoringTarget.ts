/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useState } from 'react';
import { IfcTypeEnum, type SpatialNode } from '@ifc-lite/data';
import { useViewerStore } from '@/store';
import { effectiveSpatialProject } from '@/components/viewer/hierarchy/effectiveStoreyNodes';

/** Shared destination defaults for drawings and captured surfaces. A preferred
 * initial destination never replaces an explicit choice after mounting. */
export function useIfcAuthoringTarget(initialTarget?: { modelId: string; containerId?: number }) {
  const models = useViewerStore(state => state.models);
  const activeModel = useViewerStore(state => state.activeModelId);
  const activeStorey = useViewerStore(state => state.activeStorey);
  useViewerStore(state => state.mutationVersion);
  const eligible = [...models.values()].filter(model => model.ifcDataStore?.spatialHierarchy?.project && !/\.glb$/i.test(model.sourceFile?.name ?? '') && model.schemaVersion.startsWith('IFC4'));
  const initialModel = initialTarget && eligible.some(model => model.id === initialTarget.modelId)
    ? initialTarget.modelId : activeModel ?? '';
  const [chosenModel, setChosenModel] = useState(initialModel);
  const modelId = eligible.some(model => model.id === chosenModel) ? chosenModel : eligible[0]?.id ?? '';
  const model = models.get(modelId);
  const view = useViewerStore(state => state.mutationViews.get(modelId));
  const containers: SpatialNode[] = [];
  const project = model?.ifcDataStore ? effectiveSpatialProject(model.ifcDataStore, view) : undefined;
  const pendingNodes = project ? [project] : [];
  const visited = new Set<number>();
  while (pendingNodes.length) {
    const node = pendingNodes.pop()!;
    if (visited.has(node.expressId)) continue;
    visited.add(node.expressId);
    if (node.type !== IfcTypeEnum.IfcProject) containers.push(node);
    pendingNodes.push(...node.children.slice().reverse());
  }
  const [chosenContainer, setChosenContainer] = useState<number | undefined>(
    initialTarget?.modelId === initialModel ? initialTarget.containerId : undefined,
  );
  const preferred = activeStorey?.modelId === modelId ? activeStorey.expressId : undefined;
  const containerId = containers.find(node => node.expressId === chosenContainer)?.expressId
    ?? containers.find(node => node.expressId === preferred)?.expressId
    ?? containers.find(node => node.type === IfcTypeEnum.IfcBuildingStorey)?.expressId ?? containers[0]?.expressId;
  return { modelId, containerId, eligible, containers, setChosenModel, setChosenContainer };
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { resolve as t } from '@/i18n/registry';
import { applyPatch, cleanPreview, proposePatch } from '@/lib/cfd/build';
import type { CfdEdge, CfdProposal, CfdResult, CfdSource } from '@/lib/cfd/types';

// History stores only validated preview revisions. Always keep the latest
// undo step and limit additional copies for large federations.
function retain(history: CfdResult[], result: CfdResult) {
  let remaining = 12_000_000;
  const kept = [result];
  for (const mesh of history) {
    remaining -= mesh.positions.length + mesh.indices.length;
    if (remaining < 0 || kept.length === 9) break;
    kept.push(mesh);
  }
  return kept;
}

export function useMeshRepairs(initial: CfdResult, source: CfdSource, fresh: boolean) {
  const [history, setHistory] = useState([initial]);
  const result = history[0];
  const [enabled, setEnabled] = useState(false);
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [edges, setEdges] = useState<CfdEdge[]>([]);
  const [proposal, setProposal] = useState<CfdProposal>();
  const [error, setError] = useState<string>();
  const [job, setJob] = useState<'patch' | 'clean'>();
  const applying = !!job;
  const active = useRef<AbortController | null>(null);
  const reset = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setError(undefined);
    setProposal(undefined);
    setJob(undefined);
  }, []);
  const clear = useCallback(() => {
    reset();
    setEdges([]);
    setSelectedOnly(false);
  }, [reset]);
  const onEdge = useCallback((edge: CfdEdge) => {
    if (!fresh || applying) return;
    const index = edges.findIndex(([a, b]) => a === edge[0] && b === edge[1]);
    if (index < 0 && edges.length >= 256) {
      setError(t('cfd.limit'));
      return;
    }
    reset();
    setEdges(index < 0 ? [...edges, edge] : edges.filter((_, i) => i !== index));
  }, [edges, applying, fresh, reset]);

  useEffect(() => {
    if (!fresh || edges.length < 2) return;
    const controller = new AbortController();
    active.current = controller;
    const timer = setTimeout(async () => {
      try {
        const plan = await proposePatch(result, edges, selectedOnly, controller.signal);
        if (!controller.signal.aborted) setProposal(plan);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
      }
    }, 140);
    return () => {
      clearTimeout(timer);
      controller.abort();
      active.current?.abort();
    };
  }, [result, edges, fresh, selectedOnly]);

  // Cleaning is available even with no picked edges and must be cancellable
  // on close, model changes and navigation just like a local patch.
  useEffect(() => () => active.current?.abort(), [fresh]);

  async function edit(action: 'patch' | 'clean') {
    if (!fresh || applying || (action === 'patch' ? !proposal : edges.length > 0)) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setJob(action);
    setError(undefined);
    try {
      const edited = action === 'clean' ? await cleanPreview(source, result, controller.signal)
        : await applyPatch(source, result, edges, selectedOnly, controller.signal);
      controller.signal.throwIfAborted();
      clear();
      setHistory(retain(history, edited));
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (active.current === controller) setJob(undefined);
    }
  }

  return {
    result, enabled, edges, proposal, onEdge, applying, clear, error, selectedOnly, job,
    apply: () => edit('patch'), clean: () => edit('clean'),
    selectRim(rim: CfdEdge[]) {
      if (!fresh || applying || edges.length) return;
      clear();
      setEdges(rim);
    },
    lastWasCleanup: !!history[1] && result.diagnostics.manualRepairs === history[1].diagnostics.manualRepairs,
    togglePartial() { reset(); setSelectedOnly(!selectedOnly); },
    toggle() { clear(); setEnabled(!enabled); },
    canUndo: history.length > 1,
    undo() { if (history.length > 1) { clear(); setHistory(history.slice(1)); } },
  };
}

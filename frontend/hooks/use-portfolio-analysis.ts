'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  analyzePortfolio,
  getApiBaseUrl,
  warmAnalyticsService,
} from '@/lib/api';
import {
  rememberAnalysis,
  restoreAnalysis,
  SNAPSHOT_KEY,
} from '@/lib/analysis-snapshot';
import { validatePortfolioInput } from '@/lib/portfolio-validation';
import { DEMO_ANALYSIS, DEMO_PORTFOLIOS } from '@/lib/demo-data';
import {
  analysisInputKey,
  type PortfolioSettings,
} from '@/lib/portfolio-state';
import type {
  AnalyzeRequest,
  PortfolioAnalysis,
  PositionInput,
} from '@/lib/types';

const demo = {
  analysis: DEMO_ANALYSIS,
  key: analysisInputKey({
    positions: DEMO_PORTFOLIOS['Mega-Cap Tech'],
    lookbackYears: 3,
    riskFreeRate: 0.04,
  }),
  revision: 0,
  restoredAt: null as number | null,
};

function analysisRequest(
  settings: PortfolioSettings,
  positions: PositionInput[],
): AnalyzeRequest {
  return {
    positions,
    lookback_years: settings.lookbackYears,
    risk_free_rate: settings.riskFreeRate,
    confidence_level: 0.95,
  };
}

export function usePortfolioAnalysis(
  settings: PortfolioSettings,
  validPositions: PositionInput[],
) {
  const [last, setLast] = useState(demo);
  const [failure, setFailure] = useState<{
    key: string;
    message: string;
  } | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'slow'>('idle');
  const pending = useRef<AbortController | null>(null);
  const key = analysisInputKey(settings);
  const inputsDirty = last.key !== key;
  const [saving, setSaving] = useState(false);
  const [snapshotError, setSnapshotError] = useState<'save' | 'remove' | null>(
    null,
  );
  const request = analysisRequest(settings, validPositions);

  // Restore with the draft in one render, before the inputs can be edited.
  const hydrateResult = useCallback((draft: PortfolioSettings | null) => {
    try {
      const { enabled, snapshot } = restoreAnalysis(
        window.localStorage,
        getApiBaseUrl(),
        draft &&
          analysisRequest(
            draft,
            validatePortfolioInput(draft.positions).validPositions,
          ),
      );
      setSaving(enabled);
      if (draft && snapshot) {
        setLast({
          analysis: snapshot.analysis,
          key: analysisInputKey(draft),
          revision: 1,
          restoredAt: snapshot.savedAt,
        });
      }
    } catch {
      // The dashboard independently reports blocked portfolio storage.
    }
  }, []);

  function forgetResult() {
    setSaving(false);
    setSnapshotError(null);
    setLast((current) => (current.restoredAt ? demo : current));
  }

  useEffect(() => {
    function syncRemoval(event: StorageEvent) {
      if (
        (event.key === SNAPSHOT_KEY || event.key === null) &&
        event.newValue === null
      ) {
        forgetResult();
      }
    }
    window.addEventListener('storage', syncRemoval);
    return () => window.removeEventListener('storage', syncRemoval);
  }, []);

  function persist(analysis: PortfolioAnalysis | null, optIn = false) {
    try {
      if (
        rememberAnalysis(
          window.localStorage,
          getApiBaseUrl(),
          request,
          analysis,
          optIn,
        )
      ) {
        setSaving(true);
        setSnapshotError(null);
        return;
      }
    } catch {
      // Quota and storage failures must never become API failures.
    }
    setSnapshotError('save');
  }

  function toggleSaving() {
    if (!saving) {
      persist(last.revision && !inputsDirty ? last.analysis : null, true);
      return;
    }
    try {
      window.localStorage.removeItem(SNAPSHOT_KEY);
      forgetResult();
    } catch {
      setSnapshotError('remove');
    }
  }

  useEffect(() => {
    void warmAnalyticsService();
    return () => pending.current?.abort();
  }, []);

  async function runAnalysis() {
    if (pending.current || !validPositions.length) return;
    const controller = new AbortController();
    pending.current = controller;
    setState('loading');
    setFailure(null);
    const slow = window.setTimeout(() => setState('slow'), 4000);
    const timeout = window.setTimeout(() => {
      controller.abort();
      setFailure({ key, message: 'Analysis timed out. Please try again.' });
    }, 100_000);
    try {
      const analysis = await analyzePortfolio(request, controller.signal);
      if (controller.signal.aborted) return;
      setLast((previous) => ({
        analysis,
        key,
        revision: previous.revision + 1,
        restoredAt: null,
      }));
      if (saving) persist(analysis);
    } catch (reason) {
      if (controller.signal.aborted) return;
      setFailure({
        key,
        message:
          reason instanceof Error
            ? reason.message
            : 'The analysis could not be completed.',
      });
    } finally {
      window.clearTimeout(slow);
      window.clearTimeout(timeout);
      pending.current = null;
      setState('idle');
    }
  }

  return {
    analysis: last.analysis,
    analysisRevision: last.revision,
    isDemo: last.revision === 0,
    inputsDirty,
    hydrateResult,
    restoredAt: last.restoredAt,
    saving,
    snapshotError,
    toggleSaving,
    isLoading: state !== 'idle',
    isSlow: state === 'slow',
    error: failure?.key === key ? failure.message : null,
    runAnalysis,
    cancelAnalysis: () => pending.current?.abort(),
  };
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { analyzePortfolio, warmAnalyticsService } from '@/lib/api';
import { DEMO_ANALYSIS, DEMO_PORTFOLIOS } from '@/lib/demo-data';
import {
  analysisInputKey,
  type PortfolioSettings,
} from '@/lib/portfolio-state';
import type { PositionInput } from '@/lib/types';

const demo = {
  analysis: DEMO_ANALYSIS,
  key: analysisInputKey({
    positions: DEMO_PORTFOLIOS['Mega-Cap Tech'],
    lookbackYears: 3,
    riskFreeRate: 0.04,
  }),
  revision: 0,
};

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
      const analysis = await analyzePortfolio(
        {
          positions: validPositions,
          lookback_years: settings.lookbackYears,
          risk_free_rate: settings.riskFreeRate,
          confidence_level: 0.95,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setLast((previous) => ({
        analysis,
        key,
        revision: previous.revision + 1,
      }));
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
    inputsDirty: last.key !== key,
    isLoading: state !== 'idle',
    isSlow: state === 'slow',
    error: failure?.key === key ? failure.message : null,
    runAnalysis,
    cancelAnalysis: () => pending.current?.abort(),
  };
}

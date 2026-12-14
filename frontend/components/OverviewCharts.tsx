'use client';

import { memo } from 'react';
import { BrainCircuit } from 'lucide-react';
import { useLanguage } from '@/components/LanguageProvider';
import { navigateToSection } from '@/lib/workspace-navigation';
import type { PortfolioAnalysis } from '@/lib/types';
import { ConcentrationPanel } from '@/components/ConcentrationPanel';
import { CorrelationHeatmap } from '@/components/CorrelationHeatmap';
import { DrawdownChart } from '@/components/DrawdownChart';
import { RiskContributionChart } from '@/components/RiskContributionChart';
import { RiskFlags } from '@/components/RiskFlags';
import { RiskOverview, PortfolioPerformance } from '@/components/RiskOverview';

// Editing a draft should not regenerate chart series or a 50 × 50 heatmap.
export const OverviewCharts = memo(function OverviewCharts({
  analysis,
}: {
  analysis: PortfolioAnalysis;
}) {
  const { t } = useLanguage();
  return (
    <>
      <RiskOverview analysis={analysis} />
      <div className="mt-4 grid items-start gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(310px,1fr)]">
        <div className="grid min-w-0 gap-4">
          <PortfolioPerformance analysis={analysis} />
          <DrawdownChart analysis={analysis} />
        </div>
        <div className="grid min-w-0 gap-4">
          <RiskContributionChart analysis={analysis} />
          <RiskFlags analysis={analysis} />
          <button
            type="button"
            className="flex items-center gap-3 rounded-md border border-primary/25 bg-primary/5 p-4 text-left hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-primary"
            onClick={() => navigateToSection('risk-officer')}
          >
            <BrainCircuit className="size-5 shrink-0 text-primary" />
            <span>
              <span className="block text-sm font-semibold">
                {t('Explore with Risk Officer')}
              </span>
              <span className="mt-1 block text-xs text-muted-foreground">
                {t('Understand the risks behind these numbers →')}
              </span>
            </span>
          </button>
        </div>
      </div>
      <div className="mt-4 grid items-start gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(310px,1fr)]">
        <CorrelationHeatmap analysis={analysis} />
        <ConcentrationPanel analysis={analysis} />
      </div>
    </>
  );
});

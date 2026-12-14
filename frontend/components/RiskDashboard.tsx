'use client';
import { LanguageSwitch, useLanguage } from '@/components/LanguageProvider';

import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  LoaderCircle,
  RefreshCw,
  X,
  ShieldCheck,
} from 'lucide-react';

import { DataProvenance } from '@/components/DataProvenance';
import { provenanceCopy } from '@/lib/data-provenance';
import { OverviewCharts } from '@/components/OverviewCharts';
import { PortfolioEditor } from '@/components/PortfolioEditor';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { WorkspaceNav, workspaceViews } from '@/components/WorkspaceNav';
import {
  getCurrentSection,
  getServerSection,
  subscribeToSection,
} from '@/lib/workspace-navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import { validatePortfolioInput } from '@/lib/portfolio-validation';
import { usePortfolioAnalysis } from '@/hooks/use-portfolio-analysis';
import {
  parseSavedPortfolio,
  PORTFOLIO_STORAGE_KEY,
  savePortfolio,
} from '@/lib/portfolio-state';
import { DEMO_PORTFOLIOS } from '@/lib/demo-data';
import type { DemoPortfolioName, PositionInput } from '@/lib/types';

const ComparisonPanel = lazy(() => import('@/components/ComparisonPanel'));
const StressTestPanel = lazy(() =>
  import('@/components/StressTestPanel').then((m) => ({
    default: m.StressTestPanel,
  })),
);
const OptimizationPanel = lazy(() =>
  import('@/components/OptimizationPanel').then((m) => ({
    default: m.OptimizationPanel,
  })),
);
const BacktestPanel = lazy(() =>
  import('@/components/BacktestPanel').then((m) => ({
    default: m.BacktestPanel,
  })),
);
const VarBacktestPanel = lazy(() =>
  import('@/components/VarBacktestPanel').then((m) => ({
    default: m.VarBacktestPanel,
  })),
);
const RiskOfficer = lazy(() =>
  import('@/components/RiskOfficer').then((m) => ({ default: m.RiskOfficer })),
);
const FactorExposureChart = lazy(() =>
  import('@/components/FactorExposureChart').then((m) => ({
    default: m.FactorExposureChart,
  })),
);

// Load a section on first use and keep drafts and results when switching tabs.
function WorkspacePanel({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  const { t } = useLanguage();
  const [visited, setVisited] = useState(active);
  if (!visited && active) setVisited(true);
  if (!active && !visited) return null;
  return (
    <div hidden={!active}>
      <Suspense
        fallback={
          <output className="text-sm text-muted-foreground">
            {t('Loading section…')}
          </output>
        }
      >
        {children}
      </Suspense>
    </div>
  );
}

export function RiskDashboard() {
  const { t, locale } = useLanguage();
  const dataCopy = provenanceCopy[locale];
  const activeSection = useSyncExternalStore(
    subscribeToSection,
    getCurrentSection,
    getServerSection,
  );
  const view = workspaceViews.find((item) => item.id === activeSection)!;
  const comparing = activeSection === 'compare';
  const [portfolioOpen, setPortfolioOpen] = useState(false);
  const [positions, setPositions] = useState<PositionInput[]>(() =>
    DEMO_PORTFOLIOS['Mega-Cap Tech'].map((position) => ({ ...position })),
  );
  const [preset, setPreset] = useState<DemoPortfolioName>('Mega-Cap Tech');
  const [lookbackYears, setLookbackYears] = useState(3);
  const [riskFreeRate, setRiskFreeRate] = useState(0.04);
  const [storageReady, setStorageReady] = useState(false);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const validation = useMemo(
    () => validatePortfolioInput(positions),
    [positions],
  );

  const {
    analysis,
    analysisRevision,
    inputsDirty,
    restoredAt,
    hydrateResult,
    saving,
    snapshotError,
    toggleSaving,
    isDemo,
    isLoading,
    isSlow,
    error,
    runAnalysis,
    cancelAnalysis,
  } = usePortfolioAnalysis(
    { positions, lookbackYears, riskFreeRate },
    validation.validPositions,
  );
  // Browser storage is an external system unavailable during server rendering.
  // Hydrate once after mount; gate writes so defaults cannot overwrite saved inputs.
  /* eslint-disable react/react-compiler */
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(PORTFOLIO_STORAGE_KEY);
      const saved = raw ? parseSavedPortfolio(raw) : null;
      hydrateResult(saved);
      if (raw) {
        if (saved) {
          setPositions(saved.positions);
          setLookbackYears(saved.lookbackYears);
          setRiskFreeRate(saved.riskFreeRate);
          setPreset('Custom');
        } else {
          setStorageNotice(
            'Saved portfolio could not be restored. The default portfolio is shown.',
          );
        }
      }
    } catch {
      setStorageUnavailable(true);
    }
    setStorageReady(true);
  }, [hydrateResult]);

  useEffect(() => {
    if (!storageReady) return;
    try {
      setStorageUnavailable(
        !savePortfolio(window.localStorage, {
          positions,
          lookbackYears,
          riskFreeRate,
        }),
      );
    } catch {
      setStorageUnavailable(true);
    }
  }, [positions, lookbackYears, riskFreeRate, storageReady]);
  /* eslint-enable react/react-compiler */

  function updatePositions(next: PositionInput[]) {
    setPositions(next);
    setStorageNotice(null);
    if (preset !== 'Custom') setPreset('Custom');
  }

  const showingSaved =
    restoredAt !== null &&
    (activeSection === 'overview' ||
      activeSection === 'factor-exposure' ||
      activeSection === 'risk-officer');

  return (
    <main className="risk-workspace min-h-screen bg-background text-foreground">
      <a
        href="#workspace-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('workspace-content')?.focus();
        }}
        className="sr-only z-50 bg-primary p-3 text-primary-foreground focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        {t('Skip to analysis')}
      </a>
      <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-2 border-b border-border bg-background px-3 sm:px-4 lg:px-5">
        <div className="flex items-center gap-1.5 sm:gap-3">
          <Activity
            className="hidden size-7 text-primary min-[380px]:block"
            aria-hidden="true"
          />
          <span className="text-lg font-semibold tracking-tight sm:text-xl">
            RiskLens
          </span>
          <span className="hidden border-l border-border pl-3 text-xs text-muted-foreground sm:block">
            {t('PORTFOLIO RISK TERMINAL')}
          </span>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-3">
          <LanguageSwitch />
          <span className="hidden items-center gap-1.5 text-xs text-muted-foreground md:flex">
            <ShieldCheck className="size-3.5 text-emerald-300" />
            {t('Python-computed metrics')}
          </span>
          <Badge
            className={
              comparing
                ? 'rounded border-primary/20 bg-primary/10 text-primary'
                : !isDemo && !showingSaved
                  ? 'rounded border-emerald-400/20 bg-emerald-400/10 text-emerald-300'
                  : 'rounded border-amber-300/20 bg-amber-300/10 text-amber-200'
            }
          >
            {!comparing && (
              <span
                className={`size-1.5 rounded-full ${!isDemo && !showingSaved ? 'bg-emerald-400' : 'bg-amber-300'}`}
              />
            )}
            {comparing
              ? t('A/B comparison')
              : activeSection === 'var-backtest'
                ? t('MODEL VALIDATION')
                : activeSection === 'stress-testing'
                  ? dataCopy.stressBadge
                  : activeSection === 'optimization' ||
                      activeSection === 'backtest'
                    ? dataCopy.simulationBadge
                    : showingSaved
                      ? locale === 'zh'
                        ? '本机快照'
                        : 'SAVED RESULT'
                      : !isDemo
                        ? t('HISTORICAL DATA')
                        : t('DEMO SNAPSHOT')}
          </Badge>
        </div>
      </header>

      <div className="grid min-h-[calc(100dvh-4rem)] lg:grid-cols-[260px_minmax(0,1fr)]">
        <aside
          aria-label={t('Portfolio workspace')}
          className="min-w-0 border-b border-border bg-sidebar lg:sticky lg:top-16 lg:h-[calc(100dvh-4rem)] lg:scroll-pb-24 lg:overflow-y-auto lg:border-r lg:border-b-0"
        >
          <WorkspaceNav active={activeSection} />
          {comparing && (
            <div className="hidden px-4 py-5 lg:block">
              <p className="section-label">{t('Comparison method')}</p>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                {t(
                  'Both portfolios rebalance daily at the selected weights. Trading costs are excluded.',
                )}
              </p>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                {t(
                  'The common history may be shorter than the requested period.',
                )}
              </p>
            </div>
          )}
          <div
            hidden={comparing}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center lg:block"
          >
            <button
              type="button"
              className={`flex items-center gap-1 px-3 py-3 text-sm sm:gap-2 sm:px-4 lg:hidden ${portfolioOpen ? 'col-span-2 justify-between' : ''}`}
              aria-expanded={portfolioOpen}
              aria-controls="portfolio-controls"
              onClick={() => setPortfolioOpen(!portfolioOpen)}
            >
              <span>
                {t('Portfolio')}{' '}
                <span className="text-muted-foreground">
                  · {positions.length}
                </span>
                <span className="hidden sm:inline"> {t('positions')}</span>
              </span>
              <ChevronDown
                className={`size-4 transition-transform ${portfolioOpen ? 'rotate-180' : ''}`}
              />
            </button>
            <div
              id="portfolio-controls"
              className={portfolioOpen ? 'col-span-2' : 'hidden lg:block'}
            >
              <div className="grid grid-cols-2 gap-3 border-b border-border px-4 py-3">
                <div>
                  <label
                    htmlFor="analysis-lookback"
                    className="text-xs text-muted-foreground"
                  >
                    {t('Lookback')}
                  </label>
                  <NativeSelect
                    id="analysis-lookback"
                    className="mt-1 w-full"
                    size="sm"
                    value={lookbackYears}
                    disabled={isLoading}
                    onChange={(event) => {
                      setLookbackYears(Number(event.target.value));
                      setStorageNotice(null);
                    }}
                  >
                    <NativeSelectOption value="1">
                      {t('1 year')}
                    </NativeSelectOption>
                    <NativeSelectOption value="3">
                      {t('3 years')}
                    </NativeSelectOption>
                    <NativeSelectOption value="5">
                      {t('5 years')}
                    </NativeSelectOption>
                  </NativeSelect>
                </div>
                <div>
                  <label
                    htmlFor="analysis-risk-free"
                    className="text-xs text-muted-foreground"
                  >
                    {t('Risk-free rate')}
                  </label>
                  <div className="relative mt-1">
                    <Input
                      id="analysis-risk-free"
                      type="number"
                      min="-10"
                      max="50"
                      step="0.1"
                      value={Number((riskFreeRate * 100).toFixed(2))}
                      disabled={isLoading}
                      onChange={(event) => {
                        setRiskFreeRate(Number(event.target.value) / 100);
                        setStorageNotice(null);
                      }}
                      className="h-8 rounded pr-6 font-mono text-sm"
                    />
                    <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                      %
                    </span>
                  </div>
                </div>
              </div>
              <PortfolioEditor
                positions={positions}
                preset={preset}
                onPresetChange={setPreset}
                onChange={updatePositions}
                validation={validation}
                isLoading={isLoading}
              />
              <label className="flex cursor-pointer items-start gap-2 px-4 pb-3 text-xs leading-5 text-muted-foreground">
                <input
                  type="checkbox"
                  className="mt-1 accent-primary"
                  checked={saving}
                  disabled={!storageReady || isLoading}
                  onChange={toggleSaving}
                />
                <span>
                  {locale === 'zh'
                    ? '在本机保存上次分析结果'
                    : 'Save last analysis on this device'}
                  {saving && (
                    <span className="block">
                      {locale === 'zh'
                        ? '取消勾选可删除结果，保留持仓设置。'
                        : 'Uncheck to delete the result and keep portfolio settings.'}
                    </span>
                  )}
                </span>
              </label>
            </div>
            <div
              className={`bg-sidebar p-3 lg:sticky lg:bottom-0 lg:z-10 lg:border-t lg:border-border ${portfolioOpen ? 'col-span-2' : ''}`}
            >
              {isLoading ? (
                <div className="flex items-center justify-between gap-2 text-sm text-primary">
                  <output className="inline-flex items-center gap-2">
                    <LoaderCircle
                      aria-hidden="true"
                      className="size-4 motion-safe:animate-spin"
                    />
                    {t('Analyzing…')}
                  </output>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={t('Stop waiting')}
                    onClick={cancelAnalysis}
                  >
                    <X aria-hidden="true" /> {t('Cancel')}
                  </Button>
                </div>
              ) : (
                <Button
                  className="h-9 w-full rounded px-3 font-semibold"
                  disabled={!validation.isValid}
                  onClick={() => {
                    setStorageNotice(null);
                    void runAnalysis();
                  }}
                >
                  {!isDemo && !inputsDirty ? (
                    <>
                      <RefreshCw /> {t('Refresh analysis')}
                    </>
                  ) : (
                    t('Analyze portfolio')
                  )}
                </Button>
              )}
            </div>
          </div>
        </aside>

        <div
          id="workspace-content"
          className="min-w-0 p-4 lg:p-5"
          tabIndex={-1}
        >
          <div className="mb-3">
            <h1 className="text-2xl font-semibold tracking-tight">
              {t(view.title)}
            </h1>
            {activeSection !== 'overview' && (
              <p className="mt-1 text-sm text-muted-foreground">
                {t(view.description)}
              </p>
            )}
          </div>
          {!comparing && showingSaved && (
            <output className="mb-1 block text-xs leading-5 text-amber-200">
              {locale === 'zh' ? '上次分析存于本机 ' : 'Saved on this device '}
              <time dateTime={new Date(restoredAt).toISOString()}>
                {new Date(restoredAt).toLocaleString(
                  locale === 'zh' ? 'zh-CN' : 'en-US',
                  { dateStyle: 'medium', timeStyle: 'short' },
                )}
              </time>
              {locale === 'zh' ? ' · 尚未刷新' : ' · Not refreshed'}
            </output>
          )}
          {!comparing && snapshotError && (
            <output className="mb-3 block text-xs leading-5 text-amber-200">
              {snapshotError === 'remove'
                ? locale === 'zh'
                  ? '无法删除本机结果。请检查浏览器存储权限后重试。'
                  : 'Could not delete the saved result. Check browser storage access and retry.'
                : locale === 'zh'
                  ? '本次结果未能保存在本机，仍可正常分析。'
                  : 'Could not save this result on your device. Analysis is still available.'}
            </output>
          )}
          {!comparing && isSlow && (
            <output className="mb-3 block border-l-2 border-primary bg-primary/5 px-3 py-2 text-sm">
              {t(
                'Still waiting for historical data. The first request after inactivity can take about a minute.',
              )}
            </output>
          )}
          {!comparing && (storageNotice || storageUnavailable) && (
            <output className="mb-3 block text-xs leading-5 text-muted-foreground">
              {storageUnavailable
                ? t(
                    'Portfolio could not be saved on this device. You can still run analyses.',
                  )
                : storageNotice && t(storageNotice)}
            </output>
          )}
          {!comparing && error && (
            <Alert variant="destructive" className="mb-3 rounded-sm">
              <AlertTriangle />
              <AlertTitle>{t('Analysis unavailable')}</AlertTitle>
              <AlertDescription>
                {t(error)}{' '}
                {isDemo
                  ? t('The labeled demo snapshot remains visible.')
                  : showingSaved
                    ? locale === 'zh'
                      ? '仍显示本机保存的上次分析结果。'
                      : 'The saved result is still shown.'
                    : t('The previous historical analysis remains visible.')}
              </AlertDescription>
            </Alert>
          )}

          {activeSection === 'overview' && (
            <>
              <DataProvenance
                compact
                needsUpdate={inputsDirty}
                quality={analysis.data_quality}
                demo={isDemo}
              />
              <OverviewCharts analysis={analysis} />
            </>
          )}
          <WorkspacePanel active={comparing}>
            {storageReady && (
              <ComparisonPanel
                positions={positions}
                lookbackYears={lookbackYears}
                riskFreeRate={riskFreeRate}
              />
            )}
          </WorkspacePanel>
          <WorkspacePanel active={activeSection === 'factor-exposure'}>
            <DataProvenance
              compact
              needsUpdate={inputsDirty}
              quality={analysis.data_quality}
              demo={isDemo}
            />
            {activeSection === 'factor-exposure' && (
              <FactorExposureChart analysis={analysis} />
            )}
          </WorkspacePanel>
          <WorkspacePanel active={activeSection === 'stress-testing'}>
            <p className="mb-3 border border-amber-300/20 bg-amber-300/5 p-3 text-sm text-amber-200">
              {dataCopy.stress}
            </p>
            <StressTestPanel positions={positions} />
          </WorkspacePanel>
          <WorkspacePanel active={activeSection === 'risk-officer'}>
            <DataProvenance
              compact
              needsUpdate={inputsDirty}
              quality={analysis.data_quality}
              demo={isDemo}
            />
            {inputsDirty ? (
              <output
                id="risk-officer"
                className="block rounded-md border border-primary/30 bg-card p-5 text-sm"
              >
                <p className="font-semibold">
                  {t('Risk Officer needs an updated analysis')}
                </p>
                <p className="mt-2 text-muted-foreground">
                  {t(
                    'Analyze the current portfolio before asking about its risks.',
                  )}
                </p>
              </output>
            ) : (
              <RiskOfficer key={analysisRevision} analysis={analysis} />
            )}
          </WorkspacePanel>
          <WorkspacePanel active={activeSection === 'optimization'}>
            <OptimizationPanel
              positions={positions}
              lookbackYears={lookbackYears}
              riskFreeRate={riskFreeRate}
            />
          </WorkspacePanel>
          <WorkspacePanel active={activeSection === 'backtest'}>
            <BacktestPanel
              positions={positions}
              lookbackYears={lookbackYears}
              riskFreeRate={riskFreeRate}
            />
          </WorkspacePanel>
          <WorkspacePanel active={activeSection === 'var-backtest'}>
            <VarBacktestPanel
              positions={positions}
              lookbackYears={lookbackYears}
              active={activeSection === 'var-backtest'}
            />
          </WorkspacePanel>
          <footer className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border py-3 text-xs text-muted-foreground">
            <span>{t('Historical analysis · Hypothetical scenarios')}</span>
          </footer>
          {locale === 'zh' && (
            <p className="text-xs leading-5 text-muted-foreground">
              金额单位为美元。部分后端自由文本保留英文原文；语言切换不改变数据、计算结果或模型假设。
            </p>
          )}
        </div>
      </div>
    </main>
  );
}

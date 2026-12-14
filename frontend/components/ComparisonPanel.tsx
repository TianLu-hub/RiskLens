'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Columns2,
  Copy,
  LoaderCircle,
  Pencil,
  RotateCcw,
  X,
} from 'lucide-react';
import { useLanguage } from '@/components/LanguageProvider';
import { PortfolioEditor } from '@/components/PortfolioEditor';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { comparePortfolios } from '@/lib/api';
import type { ComparisonRequest, ComparisonResult } from '@/lib/comparison';
import { DEMO_PORTFOLIOS } from '@/lib/demo-data';
import { validatePortfolioInput } from '@/lib/portfolio-validation';
import type { DemoPortfolioName, PositionInput } from '@/lib/types';
import { ComparisonResults } from './ComparisonResults';

type Draft = { positions: PositionInput[]; preset: DemoPortfolioName };
type Props = {
  positions: PositionInput[];
  lookbackYears: number;
  riskFreeRate: number;
};

function Allocation({
  side,
  draft,
  editing,
  loading,
  linked,
  onChange,
  onToggle,
  onReset,
  compact,
}: {
  side: 'A' | 'B';
  draft: Draft;
  editing: boolean;
  loading: boolean;
  linked?: boolean;
  onChange: (next: Draft) => void;
  onToggle: () => void;
  onReset: () => void;
  compact: boolean;
}) {
  const { locale, t } = useLanguage();
  const zh = locale === 'zh';
  const { positions, preset } = draft;
  const validation = validatePortfolioInput(positions);
  const a = side === 'A';
  const name = linked ? (zh ? '当前组合' : 'Current portfolio') : t(preset);
  const accent = a ? 'text-[#69b8ff]' : 'text-[#f6b859]';
  const reset = a
    ? zh
      ? '恢复当前持仓'
      : 'Use current'
    : zh
      ? '复制 A'
      : 'Copy A';
  return (
    <section
      aria-label={(zh ? '组合 ' : 'Portfolio ') + side}
      className="min-w-0 overflow-hidden rounded-md border border-border bg-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <span
            className={`grid size-6 place-items-center rounded-sm border border-current/30 font-mono ${accent}`}
          >
            {side}
          </span>
          {name}
        </h2>
        <div className="flex items-center gap-1">
          {!linked && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              disabled={loading}
              onClick={onReset}
            >
              {a ? <RotateCcw /> : <Copy />}
              {reset}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            aria-expanded={editing}
            onClick={onToggle}
          >
            {editing ? (
              zh ? (
                '收起'
              ) : (
                'Done'
              )
            ) : (
              <>
                <Pencil />
                {zh ? '编辑' : 'Edit'}
              </>
            )}
          </Button>
        </div>
      </div>
      {editing ? (
        <div className="border-t border-border">
          <PortfolioEditor
            {...draft}
            validation={validation}
            isLoading={loading}
            presetLabel={
              zh ? '组合 ' + side + ' 模板' : 'Portfolio ' + side + ' preset'
            }
            onChange={(next) => onChange({ positions: next, preset: 'Custom' })}
            onPresetChange={(value) =>
              onChange({
                positions: DEMO_PORTFOLIOS[value].map((p) => ({ ...p })),
                preset: value,
              })
            }
          />
        </div>
      ) : !validation.isValid ? (
        <p className="px-4 pb-3 text-sm text-amber-300">
          {t(validation.message!)}
        </p>
      ) : compact ? (
        <ul className="flex max-h-20 flex-wrap gap-x-3 gap-y-1 overflow-y-auto px-3 pb-2 font-mono text-xs">
          {positions.map(({ ticker, weight }) => (
            <li key={ticker} className="whitespace-nowrap">
              {ticker}{' '}
              <span className={accent}>
                {Number((weight * 100).toFixed(2))}%
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="max-h-56 overflow-y-auto border-t border-border px-3 py-2">
          {positions.map(({ ticker, weight }) => (
            <li
              key={ticker}
              className="flex items-center gap-3 py-1.5 font-mono text-sm"
            >
              <span className="min-w-14 truncate" title={ticker}>
                {ticker}
              </span>
              <div
                aria-hidden="true"
                className="h-1.5 min-w-6 flex-1 overflow-hidden rounded-sm bg-muted"
              >
                <div
                  className={`h-full bg-current ${accent}`}
                  style={{ width: weight * 100 + '%' }}
                />
              </div>
              <span className="min-w-16 text-right">
                {Number((weight * 100).toFixed(2))}%
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function ComparisonPanel({
  positions,
  lookbackYears,
  riskFreeRate,
}: Props) {
  const { t, locale } = useLanguage();
  const zh = locale === 'zh';
  // Follow the main editor until A is detached. B always belongs to this workspace.
  const [customA, setA] = useState<Draft | null>(null);
  const a: Draft = customA ?? { positions, preset: 'Custom' };
  const [b, setB] = useState<Draft>(() => ({
    positions: DEMO_PORTFOLIOS['Balanced 60/40'].map((p) => ({ ...p })),
    preset: 'Balanced 60/40',
  }));
  const [editA, openA] = useState(false);
  const [editB, openB] = useState(false);
  const [period, setPeriod] = useState<number | null>(null);
  const [rate, setRate] = useState<string | null>(null);
  const years = period ?? lookbackYears;
  const rateText = rate ?? String(Number((riskFreeRate * 100).toFixed(4)));
  const rateValid =
    rateText !== '' && Number(rateText) >= -10 && Number(rateText) <= 50;
  const validA = validatePortfolioInput(a.positions);
  const validB = validatePortfolioInput(b.positions);
  const request: ComparisonRequest = {
    positions_a: validA.validPositions,
    positions_b: validB.validPositions,
    lookback_years: years,
    risk_free_rate: Number(rateText) / 100,
  };
  const ready = validA.isValid && validB.isValid && rateValid;
  const key = ready ? JSON.stringify(request) : null;
  const [last, setLast] = useState<{
    key: string;
    result: ComparisonResult;
  } | null>(null);
  const [failure, setFailure] = useState<{
    key: string;
    message: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const result = last?.key === key ? last?.result : undefined;
  const error = failure?.key === key && failure.message;
  useEffect(() => () => pending.current?.abort(), []);

  async function compare() {
    if (!key || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setFailure(null);
    openA(false);
    openB(false);
    const timer = window.setTimeout(() => {
      controller.abort();
      setFailure({ key, message: 'Analysis timed out. Please try again.' });
    }, 100_000);
    try {
      const data = await comparePortfolios(request, controller.signal);
      if (!controller.signal.aborted) setLast({ key, result: data });
    } catch (e) {
      if (!controller.signal.aborted)
        setFailure({
          key,
          message:
            e instanceof Error
              ? e.message
              : 'The comparison service could not be reached. Please try again.',
        });
    } finally {
      window.clearTimeout(timer);
      pending.current = null;
      setBusy(false);
    }
  }
  const compact = Boolean(result) && !editA && !editB;
  return (
    <div className="space-y-4">
      <div className="grid min-w-0 items-start gap-3 md:grid-cols-2">
        <Allocation
          side="A"
          draft={a}
          linked={!customA}
          onChange={setA}
          onReset={() => {
            setA(null);
            openA(false);
          }}
          editing={editA}
          onToggle={() => openA(!editA)}
          loading={busy}
          compact={compact}
        />
        <Allocation
          side="B"
          draft={b}
          onChange={setB}
          onReset={() => {
            setB({
              positions: a.positions.map((p) => ({ ...p })),
              preset: 'Custom',
            });
            openB(true);
          }}
          editing={editB}
          onToggle={() => openB(!editB)}
          loading={busy}
          compact={compact}
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-y border-border py-3">
        <fieldset
          className="flex items-center gap-2"
          aria-label={t('Lookback')}
        >
          <span className="text-sm text-muted-foreground">{t('Lookback')}</span>
          <div className="inline-flex rounded border border-border p-0.5">
            {[1, 3, 5].map((y) => (
              <button
                key={y}
                type="button"
                disabled={busy}
                className="rounded-sm px-3 py-1.5 text-sm font-medium text-muted-foreground aria-pressed:bg-primary/15 aria-pressed:text-primary"
                aria-pressed={years === y}
                onClick={() => setPeriod(y)}
              >
                {y}
                {zh ? ' 年' : 'Y'}
              </button>
            ))}
          </div>
        </fieldset>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          {t('Risk-free rate')}
          <span className="relative">
            <Input
              type="number"
              min="-10"
              max="50"
              step="any"
              aria-invalid={!rateValid}
              className="h-9 w-[6.5rem] pr-6 font-mono text-foreground"
              disabled={busy}
              value={rateText}
              onChange={(event) => setRate(event.target.value)}
            />
            <span className="pointer-events-none absolute right-2 top-2">
              %
            </span>
          </span>
        </label>
        {busy ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => pending.current?.abort()}
            className="ml-auto w-full sm:w-auto"
          >
            <X />
            {t('Stop waiting')}
          </Button>
        ) : (
          <Button
            type="button"
            className="ml-auto w-full sm:w-auto"
            disabled={!key}
            onClick={compare}
          >
            <Columns2 />
            {zh ? '对比组合' : 'Compare portfolios'}
          </Button>
        )}
      </div>
      {!rateValid && (
        <p role="alert" className="text-sm text-amber-300">
          {zh
            ? '无风险利率须在 -10% 到 50% 之间。'
            : 'Enter a risk-free rate between -10% and 50%.'}
        </p>
      )}
      {busy && (
        <output className="flex items-center gap-2 text-sm text-primary">
          <LoaderCircle className="size-4 animate-spin" />
          {zh
            ? '正在获取共同交易日行情并计算风险…'
            : 'Comparing portfolios on shared trading dates…'}
        </output>
      )}
      {error && (
        <p className="text-sm text-red-300" role="alert">
          {t(error)}{' '}
          {result &&
            (zh ? '保留上次结果。' : 'Previous results remain visible.')}
        </p>
      )}
      {last && !result && !busy && !error && (
        <output className="block text-sm text-amber-300">
          {zh
            ? '输入已变化，请重新对比。'
            : 'Inputs changed. Compare again for updated results.'}
        </output>
      )}
      {result ? (
        <ComparisonResults result={result} />
      ) : (
        !busy && (
          <p className="text-sm leading-relaxed text-muted-foreground">
            {zh
              ? '使用 Yahoo Finance 历史日行情，可查看收益、回撤、风险贡献和四个假设压力情景。'
              : 'Compare performance, drawdowns and risk contributions using historical Yahoo Finance prices, then review four hypothetical shocks.'}
          </p>
        )
      )}
    </div>
  );
}

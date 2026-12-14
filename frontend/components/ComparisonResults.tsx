'use client';

import type { ReactNode } from 'react';
import { DataProvenance } from '@/components/DataProvenance';
import { useLanguage } from '@/components/LanguageProvider';
import { MetricHelp } from '@/components/MetricHelp';
import {
  changeTone,
  comparisonMetrics,
  comparisonSummary,
  displayCompared,
  type ComparedValue,
  type ComparisonResult,
} from '@/lib/comparison';
import { ComparisonChart, ComparisonContributions } from './ComparisonCharts';

function Values({
  value,
  direction = 'higher',
  ratio = false,
}: {
  value: ComparedValue;
  direction?: 'higher' | 'lower' | 'neutral';
  ratio?: boolean;
}) {
  return (
    <>
      <td>{displayCompared(value.a, ratio)}</td>
      <td>{displayCompared(value.b, ratio)}</td>
      <td className={changeTone(value.delta, direction, ratio)}>
        {displayCompared(value.delta, ratio, true)}
      </td>
    </>
  );
}

function ComparisonTable({
  title,
  note,
  children,
}: {
  title: string;
  note: string;
  children: ReactNode;
}) {
  return (
    <div className="overflow-x-auto rounded-md border border-border bg-card">
      <table className="w-full text-right text-xs sm:text-sm">
        <thead className="border-b border-border text-muted-foreground [&_th]:px-2 [&_th]:py-3 sm:[&_th]:px-4">
          <tr>
            <th scope="col" className="text-left text-foreground">
              {title}
            </th>
            <th scope="col" className="w-1/6 text-[#69b8ff]">
              A
            </th>
            <th scope="col" className="w-1/6 text-[#f6b859]">
              B
            </th>
            <th scope="col" className="w-1/5 whitespace-nowrap">
              Δ B − A
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/70 [&_th]:p-2 [&_th]:text-left [&_th]:font-normal [&_td]:whitespace-nowrap [&_td]:p-2 [&_td]:font-mono sm:[&_th]:px-4 sm:[&_td]:px-4">
          {children}
        </tbody>
      </table>
      <p className="sticky left-0 border-t border-border px-3 py-2 text-xs leading-5 text-muted-foreground sm:px-4">
        {note}
      </p>
    </div>
  );
}

function ShockTable({ scenarios }: Pick<ComparisonResult, 'scenarios'>) {
  const { t, locale } = useLanguage();
  const zh = locale === 'zh';
  const assumptions = new Map(
    scenarios.flatMap((s) => s.assumptions.map((a) => [a.id, a] as const)),
  );
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-amber-200">
        {zh
          ? '假设压力测试 · 简化情景，非预测'
          : 'Hypothetical stress tests · Simplified scenarios, not forecasts'}
      </h2>
      <ComparisonTable
        title={zh ? '情景收益估计' : 'Estimated return by scenario'}
        note={
          zh
            ? '假设市场、科技和利率冲击线性叠加。利率冲击只作用于已设久期的债券 ETF。'
            : 'Market, technology and rate shocks add linearly. Rates affect only bond ETFs with mapped durations.'
        }
      >
        {scenarios.map((s) => {
          const inputs = [
            s.market_shock &&
              (zh ? '大盘 ' : 'Market ') + displayCompared(s.market_shock),
            s.tech_shock &&
              (zh ? '科技 ' : 'Tech ') + displayCompared(s.tech_shock),
            s.rates_shock_bps &&
              (zh ? '利率 ' : 'Rates ') +
                (s.rates_shock_bps > 0 ? '+' : '') +
                s.rates_shock_bps +
                (zh ? ' 基点' : ' bps'),
          ].filter(Boolean);
          return (
            <tr key={s.name}>
              <th scope="row">
                {t(s.name)}
                {inputs.length > 1 && (
                  <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                    {inputs.join(' · ')}
                  </span>
                )}
              </th>
              <Values value={s.impact} />
            </tr>
          );
        })}
      </ComparisonTable>
      <details className="text-xs leading-5 text-muted-foreground">
        <summary className="w-fit cursor-pointer text-primary">
          {zh
            ? '查看静态兜底假设（非实时数据）'
            : 'Fallback modeling assumptions (static)'}
        </summary>
        <dl className="mt-2 grid gap-2 sm:grid-cols-2">
          {[...assumptions.values()].map((item) => (
            <div key={item.id} className="border-l border-border pl-3">
              <dt className="text-foreground">
                {t(item.label)} · {t(item.value)}
              </dt>
              <dd>{t(item.description)}</dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  );
}

export function ComparisonResults({ result }: { result: ComparisonResult }) {
  const { t, locale } = useLanguage();
  const zh = locale === 'zh';
  const quality = result.data_quality;
  const summary = comparisonSummary(result.metrics, locale);
  return (
    <div className="space-y-4">
      <div
        aria-live="polite"
        className="space-y-1 border-l-2 border-primary bg-primary/5 px-3 py-2 text-sm leading-relaxed"
      >
        {summary && <p>{summary}</p>}
        <p className="text-xs text-muted-foreground">
          {zh ? '共同样本' : 'Shared sample'} · {quality.start_date} →{' '}
          {quality.end_date} · {quality.observations}{' '}
          {zh ? '个日收益观测值' : 'daily returns'}
        </p>
        <p className="text-xs text-muted-foreground lg:hidden">
          {t(
            'Both portfolios rebalance daily at the selected weights. Trading costs are excluded.',
          )}
        </p>
        {quality.warnings.map((warning) => (
          <p className="text-xs text-amber-200" key={warning}>
            {t(warning)}
          </p>
        ))}
      </div>
      <ComparisonChart result={result} />
      <ComparisonTable
        title={zh ? '历史风险与收益' : 'Historical risk and return'}
        note={
          zh
            ? '差值为 B 减 A。百分比之差以百分点（pp）显示，夏普比率和 Beta 显示数值差。VaR 和 CVaR 按损失表示。'
            : 'Differences are B minus A in percentage points (pp), except for Sharpe and beta, which use raw differences. VaR and CVaR use the loss convention.'
        }
      >
        {comparisonMetrics.map(([key, label, help, direction]) => (
          <tr key={key}>
            <th scope="row">
              <div className="flex items-center gap-1.5">
                {t(label)}
                <MetricHelp metric={help} />
              </div>
            </th>
            <Values
              value={result.metrics[key]}
              direction={direction}
              ratio={key === 'sharpe_ratio' || key === 'market_beta'}
            />
          </tr>
        ))}
      </ComparisonTable>
      <ComparisonContributions result={result} />
      <DataProvenance compact quality={quality} />
      <ShockTable scenarios={result.scenarios} />
    </div>
  );
}

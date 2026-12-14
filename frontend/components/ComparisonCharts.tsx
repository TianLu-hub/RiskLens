'use client';

import { memo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts';
import { useLanguage } from '@/components/LanguageProvider';
import { MetricHelp } from '@/components/MetricHelp';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';
import {
  displayCompared as percent,
  type ComparisonResult,
} from '@/lib/comparison';

type Props = { result: ComparisonResult };
const palette = { A: '#69b8ff', B: '#f6b859', SPY: '#a0afc0' };
const axisFormat = new Intl.NumberFormat('en-US', {
  style: 'percent',
  maximumFractionDigits: 2,
});

export const ComparisonChart = memo(function ComparisonChart({
  result,
}: Props) {
  const { t, locale } = useLanguage();
  const zh = locale === 'zh';
  const [drawdown, setDrawdown] = useState(false);
  const [showSpy, setShowSpy] = useState(true);
  const last = result.series.at(-1);
  const label = t(drawdown ? 'Drawdown' : 'Cumulative return');
  const lines = [
    { key: drawdown ? 'drawdown_a' : 'return_a', name: 'A' },
    { key: drawdown ? 'drawdown_b' : 'return_b', name: 'B' },
    ...(!drawdown && showSpy && result.benchmark_available
      ? [{ key: 'return_spy', name: 'SPY' } as const]
      : []),
  ] as const;

  return (
    <Card className="min-w-0 bg-card ring-border">
      <CardHeader className="flex-wrap items-center justify-between gap-2 border-b border-border">
        <fieldset
          aria-label={zh ? '图表指标' : 'Chart metric'}
          className="flex rounded border border-border text-xs font-medium"
        >
          {['Cumulative return', 'Drawdown'].map((mode) => (
            <button
              type="button"
              key={mode}
              aria-pressed={drawdown === (mode === 'Drawdown')}
              onClick={() => setDrawdown(mode === 'Drawdown')}
              className="px-3 py-2 text-muted-foreground hover:bg-accent aria-pressed:bg-primary/15 aria-pressed:text-primary"
            >
              {t(mode)}
            </button>
          ))}
        </fieldset>
        {!drawdown && (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              className="size-3.5 accent-primary"
              checked={result.benchmark_available && showSpy}
              disabled={!result.benchmark_available}
              onChange={(e) => setShowSpy(e.target.checked)}
            />
            {result.benchmark_available
              ? zh
                ? 'SPY 基准'
                : 'SPY benchmark'
              : zh
                ? 'SPY 基准不可用'
                : 'SPY unavailable'}
          </label>
        )}
      </CardHeader>
      <CardContent>
        <div
          className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs"
          aria-live="polite"
        >
          <span className="sr-only">{label}</span>
          {lines.map(({ name, key }) => (
            <span
              key={name}
              className="flex items-center gap-1.5"
              style={{ color: palette[name] }}
            >
              <span
                aria-hidden="true"
                className={`w-4 border-t-2 ${name === 'SPY' ? 'border-dashed' : ''}`}
              />
              {name}
              <strong className="font-mono text-sm font-medium">
                {percent(last?.[key] ?? null)}
              </strong>
            </span>
          ))}
          <time className="ml-auto font-mono text-muted-foreground">
            {last?.date}
          </time>
        </div>
        <ChartContainer className="h-52 w-full aspect-auto sm:h-64" config={{}}>
          <LineChart
            data={result.series}
            accessibilityLayer
            title={label}
            margin={{ left: 0, right: 8, top: 12, bottom: 0 }}
          >
            <CartesianGrid vertical={false} strokeDasharray="3 4" />
            <ReferenceLine y={0} stroke="#51606b" />
            <XAxis
              dataKey="date"
              tickLine={false}
              axisLine={false}
              minTickGap={32}
              interval="preserveStartEnd"
              tickFormatter={(value) => String(value).slice(0, 7)}
            />
            <YAxis
              width={58}
              tickLine={false}
              axisLine={false}
              tickFormatter={(value) => axisFormat.format(value)}
              domain={drawdown ? ['auto', 0] : ['auto', 'auto']}
            />
            <ChartTooltip
              isAnimationActive={false}
              cursor={{ stroke: '#65778b', strokeDasharray: '3 3' }}
              content={
                <ChartTooltipContent
                  formatter={(value, name, entry) => (
                    <div className="flex w-full justify-between gap-4">
                      <span style={{ color: entry.color }}>{name}</span>
                      <span className="font-mono">
                        {percent(Number(value))}
                      </span>
                    </div>
                  )}
                />
              }
            />
            {lines.map(({ name, key }) => (
              <Line
                key={key}
                dataKey={key}
                name={name}
                type="linear"
                stroke={palette[name]}
                strokeWidth={name === 'SPY' ? 1.25 : 1.8}
                strokeDasharray={name === 'SPY' ? '4 4' : undefined}
                dot={false}
                activeDot={{ r: 3 }}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
});

export const ComparisonContributions = memo(function ComparisonContributions({
  result,
}: Props) {
  const { t, locale } = useLanguage();
  const rows = result.contributions;
  // Use one scale for both columns and both portfolios, including shares < 0 or > 100%.
  const values = rows
    .flatMap((r) => [r.weight_a, r.weight_b, r.risk_a, r.risk_b])
    .filter((v): v is number => v !== null);
  const min = Math.min(0, ...values);
  const span = Math.max(0, ...values) - min || 1;
  const origin = (-min / span) * 100;

  return (
    <Card className="min-w-0 bg-card ring-border">
      <CardHeader className="flex-wrap items-center justify-between gap-2 border-b border-border">
        <h3 className="section-label flex items-center gap-1">
          {t('Risk contribution')}
          <MetricHelp metric="risk-contribution" />
        </h3>
        {min < 0 && (
          <span className="text-xs text-muted-foreground">
            {locale === 'zh'
              ? '零线左侧表示负风险贡献'
              : 'Negative contributions extend left of zero'}
          </span>
        )}
      </CardHeader>
      <CardContent className="overflow-auto max-h-[28rem] pt-0">
        <table
          className="w-full text-right text-xs"
          aria-label={t('Portfolio weight vs. share of volatility')}
        >
          <thead className="sticky top-0 z-10 bg-card text-muted-foreground">
            <tr>
              <th scope="col" className="py-2 text-left font-medium">
                {t('Asset')}
              </th>
              <th scope="col" className="px-1">
                <span className="sr-only">{t('Portfolio')}</span>
              </th>
              <th scope="col" className="w-[42%] px-2 font-medium">
                {t('Weight')}
              </th>
              <th scope="col" className="w-[42%] pl-2 font-medium">
                {t('Risk share')}
              </th>
            </tr>
          </thead>
          {rows.map((row) => (
            <tbody
              className="border-t border-border font-mono tabular-nums"
              key={row.ticker}
            >
              {(['A', 'B'] as const).map((id) => (
                <tr
                  key={id}
                  className={id === 'A' ? '[&>*]:pt-2' : '[&>*]:pb-2'}
                >
                  {id === 'A' && (
                    <th
                      scope="rowgroup"
                      rowSpan={2}
                      className="py-2! pr-2 text-left font-medium"
                    >
                      {row.ticker}
                    </th>
                  )}
                  <th
                    scope="row"
                    className="px-1 text-center"
                    style={{ color: palette[id] }}
                  >
                    {id}
                  </th>
                  {(id === 'A'
                    ? [row.weight_a, row.risk_a]
                    : [row.weight_b, row.risk_b]
                  ).map((v, i) => (
                    <td
                      key={i}
                      aria-label={v == null ? t('Unavailable') : percent(v)}
                      className={i === 0 ? 'px-2' : 'pl-2'}
                    >
                      <div className="flex items-center justify-end gap-1 sm:gap-3">
                        <div
                          aria-hidden="true"
                          className="relative h-2 flex-1 bg-background"
                        >
                          {min < 0 && (
                            <i
                              className="absolute -inset-y-0.5 w-px bg-muted-foreground"
                              style={{ left: `${origin}%` }}
                            />
                          )}
                          {v !== null && (
                            <i
                              className="absolute inset-y-0"
                              style={{
                                background: palette[id],
                                left: `${origin + (Math.min(v, 0) / span) * 100}%`,
                                width: `${(Math.abs(v) / span) * 100}%`,
                              }}
                            />
                          )}
                        </div>
                        <span className="min-w-[7ch]">{percent(v)}</span>
                      </div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </CardContent>
    </Card>
  );
});

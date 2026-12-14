import type { MetricHelpId } from './metric-help';
import type {
  PortfolioAnalysis,
  PositionInput,
  StressAssumption,
} from './types';
import type { Locale } from './translations';

export type ComparisonRequest = {
  positions_a: PositionInput[];
  positions_b: PositionInput[];
  lookback_years: number;
  risk_free_rate: number;
};

export type ComparedValue = {
  a: number | null;
  b: number | null;
  delta: number | null;
};

export const comparisonMetrics = [
  ['annualized_return', 'Annualized return', 'annual-return', 'higher'],
  ['annualized_volatility', 'Annualized volatility', 'volatility', 'lower'],
  ['sharpe_ratio', 'Sharpe ratio', 'sharpe', 'higher'],
  ['var', '95% 1-day VaR', 'var', 'lower'],
  ['cvar', '95% 1-day CVaR', 'cvar', 'lower'],
  ['max_drawdown', 'Max drawdown', 'drawdown', 'higher'],
  ['market_beta', 'Market beta', 'beta', 'neutral'],
] as const satisfies ReadonlyArray<[string, string, MetricHelpId, string]>;
type Metric = (typeof comparisonMetrics)[number][0];

export type ComparisonResult = {
  metrics: Record<Metric, ComparedValue>;
  series: Array<{
    date: string;
    return_a: number;
    return_b: number;
    return_spy: number | null;
    drawdown_a: number;
    drawdown_b: number;
  }>;
  contributions: Array<{
    ticker: string;
    weight_a: number;
    weight_b: number;
    risk_a: number | null;
    risk_b: number | null;
  }>;
  scenarios: Array<{
    name: string;
    market_shock: number;
    tech_shock: number;
    rates_shock_bps: number;
    impact: ComparedValue;
    assumptions: StressAssumption[];
  }>;
  data_quality: PortfolioAnalysis['data_quality'];
  benchmark_available: boolean;
  confidence_level: number;
  risk_free_rate: number;
};

// Display the API's signed change directly. A percentage-point difference
// is distinct from a relative percent change, especially for drawdowns.
export function displayCompared(
  value: number | null,
  ratio = false,
  delta = false,
) {
  if (value === null || !Number.isFinite(value)) return 'N/A';
  const rounded = (ratio ? value : value * 100).toFixed(2);
  const n = Number(rounded);
  return (
    (delta && n > 0 ? '+' : '') +
    (n === 0 ? '0.00' : rounded) +
    (ratio ? '' : delta ? ' pp' : '%')
  );
}

export function changeTone(
  delta: number | null,
  direction: 'higher' | 'lower' | 'neutral',
  ratio = false,
) {
  if (
    delta === null ||
    direction === 'neutral' ||
    !Number.isFinite(delta) ||
    Number((ratio ? delta : delta * 100).toFixed(2)) === 0
  )
    return 'text-muted-foreground';
  return (direction === 'higher' ? delta > 0 : delta < 0)
    ? 'text-emerald-300'
    : 'text-red-300';
}

/** Describe Python deltas at the table's precision. Never rank a portfolio overall. */
export function comparisonSummary(
  metrics: ComparisonResult['metrics'],
  locale: Locale,
) {
  const zh = locale === 'zh';
  const descriptions = [
    ['annualized_return', zh ? '年化收益率' : 'annualized return'],
    ['annualized_volatility', zh ? '年化波动率' : 'volatility'],
    ['cvar', zh ? '尾部平均损失' : 'expected shortfall'],
  ] as const;
  const changes: string[] = [];
  for (const [key, label] of descriptions) {
    const change = metrics[key].delta;
    if (change == null || !Number.isFinite(change)) continue;
    const rounded = Number((change * 100).toFixed(2));
    if (!rounded) continue;
    changes.push(
      zh
        ? label + (rounded > 0 ? '更高' : '更低')
        : (rounded > 0 ? 'higher ' : 'lower ') + label,
    );
  }
  if (!changes.length) {
    if (descriptions.some(([key]) => metrics[key].delta == null)) return null;
    return zh
      ? '在当前显示精度下，两组的年化收益率、波动率和尾部平均损失相同。'
      : 'Annualized return, volatility and expected shortfall match at the displayed precision.';
  }
  return zh
    ? '在共同样本期内，B 相比 A 的' + changes.join('，') + '。'
    : 'Over the shared period, B had ' +
        new Intl.ListFormat('en', { type: 'conjunction' }).format(changes) +
        ' than A.';
}

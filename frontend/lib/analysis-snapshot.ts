import type {
  AnalyzeRequest,
  PortfolioAnalysis,
  TimeSeriesPoint,
} from './types';

// The control and the last result share a single key. Removing it revokes
// consent and deletes the result atomically, without deleting the input draft.
export const SNAPSHOT_KEY = 'risklens.analysis.v1';
const OPTED_IN = 'enabled';

type Snapshot = { analysis: PortfolioAnalysis; savedAt: number };
type LocalStore = Pick<Storage, 'getItem' | 'setItem'>;

const finite = Number.isFinite;
const count = (v: number) => Number.isInteger(v) && v >= 0;
const text = (v: unknown) => typeof v === 'string';
const optionalNumber = (v: unknown) => v === null || finite(v);
const day = (v: string) =>
  text(v) && /^\d{4}-\d{2}-\d{2}$/.test(v) && finite(Date.parse(v));

function series(points: TimeSeriesPoint[]) {
  return (
    Array.isArray(points) &&
    points.every(
      (p, i) =>
        day(p.date) && finite(p.value) && (!i || points[i - 1].date < p.date),
    )
  );
}

function historicalPrices(
  q: PortfolioAnalysis['data_quality'],
  tickers: string[],
) {
  const p = q.provenance;
  return (
    Array.isArray(q.warnings) &&
    q.warnings.every(text) &&
    q.source === 'Yahoo Finance' &&
    p?.data_type === 'historical' &&
    text(p.fetched_at) &&
    finite(Date.parse(p.fetched_at)) &&
    typeof p.cache_hit === 'boolean' &&
    [p.cached_tickers, p.fetched_tickers].every(
      (items) =>
        items == null ||
        (Array.isArray(items) &&
          items.every((ticker) => tickers.includes(ticker))),
    ) &&
    ['adjusted_close', 'unadjusted_close'].includes(p.price_basis) &&
    day(p.price_start_date) &&
    p.price_start_date < q.start_date &&
    p.aligned_price_rows === q.observations + 1 &&
    p.price_end_date === q.end_date &&
    [
      p.cache_ttl_seconds,
      p.forward_fill_limit,
      p.raw_price_rows,
      p.aligned_price_rows,
      p.dropped_price_rows,
    ].every(count) &&
    Array.isArray(p.assets) &&
    p.assets.length === tickers.length &&
    tickers.every((ticker) =>
      p.assets.some(
        (asset) =>
          asset.ticker === ticker &&
          day(asset.first_observed_date) &&
          day(asset.last_observed_date) &&
          [
            asset.observed_prices,
            asset.missing_prices,
            asset.filled_prices,
          ].every(count),
      ),
    )
  );
}

function correlations(c: PortfolioAnalysis['correlation'], tickers: string[]) {
  const n = tickers.length;
  return (
    Array.isArray(c.tickers) &&
    c.tickers.length === n &&
    c.tickers.every((ticker, i) => ticker === tickers[i]) &&
    Array.isArray(c.matrix) &&
    c.matrix.length === n &&
    c.matrix.every(
      (row) =>
        Array.isArray(row) && row.length === n && row.every(optionalNumber),
    ) &&
    Array.isArray(c.highest_correlations) &&
    c.highest_correlations.every(
      (pair) =>
        tickers.includes(pair.asset_1) &&
        tickers.includes(pair.asset_2) &&
        finite(pair.correlation),
    )
  );
}

function factors(f: PortfolioAnalysis['factor_exposure']) {
  return (
    typeof f.available === 'boolean' &&
    [f.benchmark_ticker, f.model, f.methodology].every(text) &&
    [f.benchmark_source, f.unavailable_reason].every(
      (v) => v === null || text(v),
    ) &&
    [
      f.market_beta,
      f.alpha_annualized,
      f.idiosyncratic_volatility,
      f.r_squared,
      f.smb_beta,
      f.hml_beta,
    ].every(optionalNumber) &&
    count(f.observations) &&
    Number.isInteger(f.rolling_window_days) &&
    series(f.rolling_beta)
  );
}

/** A cache read crosses a trust boundary. Validate the chart/table shapes,
 * provider identity, and the request echoed by the Python service. */
function matchesHistory(a: PortfolioAnalysis, request: AnalyzeRequest) {
  const {
    metrics: m,
    data_quality: q,
    drawdown: d,
    correlation: c,
    concentration: h,
  } = a;
  const n = request.positions.length;
  const tickers = request.positions.map((row) => row.ticker);
  return (
    n > 0 &&
    historicalPrices(q, tickers) &&
    correlations(c, tickers) &&
    factors(a.factor_exposure) &&
    q.requested_lookback_years === request.lookback_years &&
    q.observations > 0 &&
    q.observations === a.performance.length &&
    series(a.performance) &&
    a.performance[0].date === q.start_date &&
    a.performance[q.observations - 1].date === q.end_date &&
    series(d.series) &&
    d.series.length === q.observations &&
    d.series.every((row, i) => row.date === a.performance[i].date) &&
    m.confidence_level === request.confidence_level &&
    m.var_horizon_days === 1 &&
    m.risk_free_rate === request.risk_free_rate &&
    optionalNumber(m.sharpe_ratio) &&
    [
      m.annualized_return,
      m.annualized_volatility,
      m.var,
      m.cvar,
      d.max_drawdown,
      d.current_drawdown,
      h.hhi,
      h.effective_positions,
      h.largest_position,
      h.top_3_concentration,
    ].every(finite) &&
    h.position_count === n &&
    tickers.includes(h.largest_position_ticker) &&
    Array.isArray(a.risk_contributions) &&
    a.risk_contributions.length === n &&
    a.risk_contributions.every(
      (row, i) =>
        row.ticker === tickers[i] &&
        row.weight === request.positions[i].weight &&
        [
          row.risk_contribution,
          row.absolute_risk_contribution,
          row.marginal_risk,
        ].every(finite),
    ) &&
    Array.isArray(a.risk_flags) &&
    a.risk_flags.every((flag) =>
      [flag.title, flag.code, flag.detail, flag.severity].every(text),
    )
  );
}

/** Use the full validated input order, including optional initial values. */
function requestKey(request: AnalyzeRequest) {
  return JSON.stringify([
    request.lookback_years,
    request.risk_free_rate,
    request.confidence_level,
    request.positions.map(({ ticker, weight, initial_value }) => [
      ticker,
      weight,
      initial_value,
    ]),
  ]);
}

export function restoreAnalysis(
  storage: Pick<LocalStore, 'getItem'>,
  api: string,
  request: AnalyzeRequest | null,
): { enabled: boolean; snapshot: Snapshot | null } {
  const empty = { enabled: false, snapshot: null };
  const enabled = { enabled: true, snapshot: null };
  try {
    const raw = storage.getItem(SNAPSHOT_KEY);
    if (!raw) return empty;
    if (raw === OPTED_IN) return enabled;
    const entry = JSON.parse(raw);
    if (entry?.version !== 1 || entry.api !== api) return empty;
    if (!request || entry.key !== requestKey(request)) return enabled;
    if (
      !Number.isSafeInteger(entry.savedAt) ||
      entry.savedAt <= 0 ||
      entry.savedAt > Date.now() ||
      !matchesHistory(entry.analysis, request)
    )
      return enabled;
    delete entry.analysis.data_quality.requestTiming;
    return {
      enabled: true,
      snapshot: { savedAt: entry.savedAt, analysis: entry.analysis },
    };
  } catch {
    return empty;
  }
}

/** Call only on explicit opt-in, or after a successful analysis with consent.
 * Return false on quota or validation failures without interrupting the analysis. */
export function rememberAnalysis(
  storage: LocalStore,
  api: string,
  request: AnalyzeRequest,
  analysis: PortfolioAnalysis | null,
  optIn = false,
) {
  try {
    // An in-flight response must not recreate a snapshot removed by another tab.
    if (!optIn && !storage.getItem(SNAPSHOT_KEY)) return false;
    if (!analysis) {
      if (optIn) storage.setItem(SNAPSHOT_KEY, OPTED_IN);
      return optIn;
    }
    if (!matchesHistory(analysis, request)) return false;
    storage.setItem(
      SNAPSHOT_KEY,
      JSON.stringify(
        {
          version: 1,
          api,
          key: requestKey(request),
          savedAt: Date.now(),
          analysis,
        },
        (key, value) => (key === 'requestTiming' ? undefined : value),
      ),
    );
    return true;
  } catch {
    return false;
  }
}

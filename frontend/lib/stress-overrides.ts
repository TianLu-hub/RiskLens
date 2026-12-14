import type { StressTestRequest, StressTestResult } from './types';

/** Presence enables a total-return override; absence inherits factor shocks. */
export type TickerOverrideDrafts = Record<string, string>;

export const INVALID_OVERRIDE_MESSAGE =
  'Enter a total shock between -100% and 100% for every enabled ticker override. Blank is not 0%.';

export function overrideDrafts(
  shocks: Record<string, number>,
): TickerOverrideDrafts {
  return Object.fromEntries(
    Object.entries(shocks).map(([ticker, pct]) => [ticker, String(pct)]),
  );
}

export function toggleOverride(
  drafts: TickerOverrideDrafts,
  ticker: string,
  enabled: boolean,
): TickerOverrideDrafts {
  const next = { ...drafts };
  if (enabled)
    next[ticker] = Object.hasOwn(drafts, ticker) ? drafts[ticker] : '0';
  else delete next[ticker];
  return next;
}

/** Serialize user inputs only; financial calculations stay in Python. */
export function tickerShockInputs(
  tickers: string[],
  drafts: TickerOverrideDrafts,
): Record<string, number> {
  return Object.fromEntries(
    tickers
      .filter((ticker) => Object.hasOwn(drafts, ticker))
      .map((ticker) => {
        const raw = drafts[ticker].trim();
        const pct = Number(raw);
        if (!raw || !Number.isFinite(pct) || pct < -100 || pct > 100) {
          throw new Error(INVALID_OVERRIDE_MESSAGE);
        }
        return [ticker, pct / 100];
      }),
  );
}

/** Compare the form with the inputs echoed by Python, even for a late response. */
export function stressResultMatches(
  result: StressTestResult,
  request: Omit<StressTestRequest, 'ticker_shocks'>,
  drafts: TickerOverrideDrafts,
): boolean {
  const inputs = result.scenario_inputs;
  if (
    request.scenario_name !== result.scenario_name ||
    request.portfolio_value !== result.portfolio_value_before ||
    request.market_shock !== inputs.market_shock ||
    request.tech_shock !== inputs.tech_shock ||
    request.rates_shock_bps !== inputs.rates_shock_bps ||
    request.positions.length !== result.asset_contributions.length
  )
    return false;

  const weights = new Map(
    result.asset_contributions.map(({ ticker, weight }) => [ticker, weight]),
  );
  if (
    request.positions.some(
      ({ ticker, weight }) => weights.get(ticker) !== weight,
    )
  )
    return false;

  const tickers = request.positions.map(({ ticker }) => ticker);
  let shocks: Record<string, number>;
  try {
    shocks = tickerShockInputs(tickers, drafts);
  } catch {
    // A blank or invalid override cannot match a completed stress test.
    return false;
  }
  return tickers.every(
    (ticker) => shocks[ticker] === inputs.ticker_shocks[ticker],
  );
}

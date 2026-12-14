import type { ComparisonRequest, ComparisonResult } from '@/lib/comparison';
import type {
  AnalyzeRequest,
  BacktestRequest,
  BacktestResult,
  OptimizeRequest,
  OptimizationResult,
  PortfolioAnalysis,
  RiskOfficerRequest,
  RiskOfficerResult,
  StressTestRequest,
  StressTestResult,
} from '@/lib/types';
import type {
  VarBacktestRequest,
  VarBacktestResponse,
} from '@/lib/var-backtest';

const CONFIGURED_API_BASE_URL = process.env.NEXT_PUBLIC_API_URL?.replace(
  /\/$/,
  '',
);

export function getApiBaseUrl(): string {
  if (CONFIGURED_API_BASE_URL) return CONFIGURED_API_BASE_URL;

  if (
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1')
  ) {
    return 'http://localhost:8000';
  }

  throw new ApiError(
    'The deployed frontend has no backend URL. Deploy FastAPI, then set NEXT_PUBLIC_API_URL to its HTTPS origin and rebuild the frontend.',
    undefined,
    'API_URL_NOT_CONFIGURED',
  );
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly code?: string,
  ) {
    super(message);
  }
}

// Start waking a sleeping API while the user edits the portfolio. This request
// carries no positions, does not poll, and never gates an actual analysis.
let warmupStarted = false;
export async function warmAnalyticsService(): Promise<void> {
  if (warmupStarted) return;
  warmupStarted = true;
  try {
    await fetch(`${getApiBaseUrl()}/health`, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    // Real requests report their own errors, even if this check failed.
  }
}

type ErrorDetail =
  | string
  | { message?: string; code?: string }
  | Array<{ msg?: string }>;

function requestError(
  status: number,
  detail: ErrorDetail | null | undefined,
  label: string,
) {
  const fallback = `${label} failed with status ${status}.`;
  if (typeof detail === 'string')
    return new ApiError(detail || fallback, status);
  if (Array.isArray(detail)) {
    const message = detail
      .map((item) => item?.msg)
      .filter(Boolean)
      .join('; ');
    return new ApiError(message || fallback, status);
  }
  return new ApiError(detail?.message || fallback, status, detail?.code);
}

// Read only the two server measurements we own. Proxies may append their own
// metrics or omit this header. The browser duration remains useful either way.
function requestTiming(response: Response, started: number) {
  const timing: NonNullable<
    PortfolioAnalysis['data_quality']['requestTiming']
  > = { requestMs: performance.now() - started };
  const header = response.headers.get('Server-Timing');
  for (const entry of header?.split(',') ?? []) {
    const match = /^(market|analytics)\s*;\s*dur=(\d+(?:\.\d+)?)$/i.exec(
      entry.trim(),
    );
    if (!match) continue;
    const duration = Number(match[2]);
    if (!Number.isFinite(duration)) continue;
    if (match[1].toLowerCase() === 'market') timing.marketMs = duration;
    else timing.analyticsMs = duration;
  }
  return timing;
}

async function postJson<Result>(
  path: string,
  payload: unknown,
  signal: AbortSignal | undefined,
  label: string,
  networkMessage: string,
): Promise<Result> {
  const url = getApiBaseUrl() + path;
  const started = performance.now();
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (error) {
    if (
      signal?.aborted ||
      (error instanceof Error && error.name === 'AbortError')
    )
      throw error;
    throw new ApiError(networkMessage);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      detail?: ErrorDetail | null;
    } | null;
    signal?.throwIfAborted();
    throw requestError(response.status, body?.detail, label);
  }
  const result: Result = await response.json();
  signal?.throwIfAborted();
  if (
    result &&
    typeof result === 'object' &&
    'data_quality' in result &&
    result.data_quality &&
    typeof result.data_quality === 'object'
  ) {
    return {
      ...result,
      data_quality: {
        ...result.data_quality,
        requestTiming: requestTiming(response, started),
      },
    };
  }
  return result;
}

export function analyzePortfolio(
  payload: AnalyzeRequest,
  signal?: AbortSignal,
): Promise<PortfolioAnalysis> {
  return postJson(
    '/portfolio/analyze',
    payload,
    signal,
    'Analysis',
    'The analysis service could not be reached. Please try again.',
  );
}

export function comparePortfolios(
  payload: ComparisonRequest,
  signal?: AbortSignal,
): Promise<ComparisonResult> {
  return postJson(
    '/portfolio/compare',
    payload,
    signal,
    'Comparison',
    'The comparison service could not be reached. Please try again.',
  );
}

export function optimizePortfolio(
  payload: OptimizeRequest,
  signal?: AbortSignal,
): Promise<OptimizationResult> {
  return postJson(
    '/portfolio/optimize',
    payload,
    signal,
    'Optimization',
    'The optimization service could not be reached.',
  );
}

export function backtestPortfolio(
  payload: BacktestRequest,
  signal?: AbortSignal,
): Promise<BacktestResult> {
  return postJson(
    '/portfolio/backtest',
    payload,
    signal,
    'Backtest',
    'The Python backtest service could not be reached.',
  );
}

export function backtestVarPortfolio(
  payload: VarBacktestRequest,
  signal?: AbortSignal,
): Promise<VarBacktestResponse> {
  return postJson(
    '/portfolio/var-backtest',
    payload,
    signal,
    'VaR backtest',
    'The Python VaR backtest service could not be reached.',
  );
}

export function runStressTest(
  payload: StressTestRequest,
  signal?: AbortSignal,
): Promise<StressTestResult> {
  return postJson(
    '/portfolio/stress-test',
    payload,
    signal,
    'Stress test',
    'The stress test service could not be reached. Please try again.',
  );
}

export function askRiskOfficer(
  payload: RiskOfficerRequest,
  signal?: AbortSignal,
): Promise<RiskOfficerResult> {
  return postJson(
    '/ai/risk-officer',
    payload,
    signal,
    'Risk Officer request',
    'The Risk Officer service could not be reached. Please try again.',
  );
}

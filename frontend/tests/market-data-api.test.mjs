import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { translate } from '../lib/translations.ts';

// Exercise the real client with controlled upstream responses and no network.
const originalUrl = process.env.NEXT_PUBLIC_API_URL;
process.env.NEXT_PUBLIC_API_URL = 'https://example.invalid/';
const source = await readFile(
  new URL('../lib/api.ts', import.meta.url),
  'utf8',
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
  },
});
const {
  analyzePortfolio,
  comparePortfolios,
  ApiError,
  warmAnalyticsService,
  optimizePortfolio,
  backtestPortfolio,
} = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
);
if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL;
else process.env.NEXT_PUBLIC_API_URL = originalUrl;

const request = {
  positions: [{ ticker: 'SPY', weight: 1 }],
  lookback_years: 3,
  risk_free_rate: 0.04,
};

test('compare sends both allocations in one cancellable request and preserves the server sample', async (t) => {
  const payload = {
    positions_a: request.positions,
    positions_b: [{ ticker: 'BND', weight: 1 }],
    lookback_years: 1,
    risk_free_rate: 0.02,
  };
  const { signal } = new AbortController();
  const mock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      data_quality: { observations: 63 },
      benchmark_available: false,
    }),
  );
  const result = await comparePortfolios(payload, signal);
  assert.equal(mock.mock.callCount(), 1);
  const [url, options] = mock.mock.calls[0].arguments;
  assert.equal(url, 'https://example.invalid/portfolio/compare');
  assert.equal(options.method, 'POST');
  assert.deepEqual(JSON.parse(options.body), payload);
  assert.equal(options.signal, signal);
  assert.equal(result.data_quality.observations, 63);
  assert.equal(result.benchmark_available, false);
});

test('client retains measured zero durations and ignores proxy entries', async (t) => {
  const headers = {
    'Server-Timing': 'edge;dur=20, market;dur=0.00, analytics;dur=3.42',
  };
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ data_quality: { source: 'Example' } }, { headers }),
  );
  const { data_quality } = await analyzePortfolio(request);
  assert.equal(data_quality.source, 'Example');
  assert.equal(data_quality.requestTiming.marketMs, 0);
  assert.equal(data_quality.requestTiming.analyticsMs, 3.42);
  assert.ok(data_quality.requestTiming.requestMs >= 0);
});

test('legacy or malformed timings never create server measurements', async (t) => {
  const headers = {};
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ data_quality: {} }, { headers }),
  );
  for (const value of ['', 'market;dur=-1, analytics;dur=NaN', 'edge;dur=50']) {
    if (value) headers['Server-Timing'] = value;
    const { data_quality } = await optimizePortfolio(request);
    assert.deepEqual(Object.keys(data_quality.requestTiming), ['requestMs']);
  }
});

for (const errorCase of [
  {
    status: 503,
    code: 'MARKET_DATA_UNAVAILABLE',
    message:
      'Market data is temporarily unavailable for SPY. Please try again.',
    chinese: 'SPY 的行情数据暂时不可用，请稍后重试。',
  },
  {
    status: 422,
    code: 'INVALID_TICKER',
    message: 'No usable price history for: SPY',
    chinese: '以下代码暂无可用的历史价格：SPY',
  },
]) {
  test(`analysis rejects ${errorCase.status} without substituting demo data`, async (t) => {
    t.mock.method(globalThis, 'fetch', async () =>
      Response.json(
        { detail: { code: errorCase.code, message: errorCase.message } },
        { status: errorCase.status },
      ),
    );
    await assert.rejects(analyzePortfolio(request), (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, errorCase.status);
      assert.equal(error.code, errorCase.code);
      assert.equal(error.message, errorCase.message);
      assert.equal(translate('zh', error.message), errorCase.chinese);
      assert.equal(translate('en', error.message), errorCase.message);
      return true;
    });
  });
}

test('warm-up is a single best-effort health GET, never a submission or prerequisite', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/health')) throw new TypeError('warming up');
    return Response.json({ source: 'historical' });
  });
  await Promise.all([warmAnalyticsService(), warmAnalyticsService()]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://example.invalid/health');
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(calls[0].options.body, undefined);
  assert.equal(calls[0].options.credentials, 'omit');
  assert.deepEqual(await analyzePortfolio(request), { source: 'historical' });
  assert.equal(calls.length, 2);
});

test('analysis preserves validation details and handles null or non-JSON errors', async (t) => {
  const failures = [
    Response.json(
      { detail: [{ msg: 'Invalid weight' }, { msg: 'Invalid rate' }] },
      { status: 422 },
    ),
    Response.json({ detail: null }, { status: 503 }),
    new Response('Proxy timeout', { status: 504 }),
  ];
  t.mock.method(globalThis, 'fetch', async () => failures.shift());
  await assert.rejects(
    analyzePortfolio(request),
    /Invalid weight; Invalid rate/,
  );
  for (const status of [503, 504]) {
    await assert.rejects(analyzePortfolio(request), {
      status,
      message: `Analysis failed with status ${status}.`,
    });
  }
});

test('optimization and backtesting retain typed market failures', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json(
      { detail: { code: 'MARKET_DATA_UNAVAILABLE', message: 'Try later' } },
      { status: 503 },
    ),
  );
  for (const fn of [optimizePortfolio, backtestPortfolio]) {
    await assert.rejects(fn(request), {
      status: 503,
      code: 'MARKET_DATA_UNAVAILABLE',
      message: 'Try later',
    });
  }
});

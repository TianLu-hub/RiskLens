import assert from 'node:assert/strict';
import test from 'node:test';
import { DEMO_ANALYSIS, DEMO_PORTFOLIOS } from '../lib/demo-data.ts';
import {
  restoreAnalysis,
  rememberAnalysis,
  SNAPSHOT_KEY,
} from '../lib/analysis-snapshot.ts';

const api = 'https://example.invalid';
const request = {
  positions: DEMO_PORTFOLIOS['Mega-Cap Tech'],
  lookback_years: 3,
  risk_free_rate: 0.04,
  confidence_level: 0.95,
};

function storage() {
  const items = new Map();
  return {
    setItem: (key, value) => items.set(key, value),
    getItem: (key) => items.get(key) ?? null,
    removeItem: (key) => items.delete(key),
  };
}

// Mock the wire format offline. The actual demo lacks provider provenance.
function response() {
  const a = structuredClone(DEMO_ANALYSIS);
  const q = a.data_quality;
  const rows = a.performance.length + 1;
  Object.assign(q, {
    source: 'Yahoo Finance',
    observations: rows - 1,
    warnings: [],
    requestTiming: { requestMs: 10 },
    provenance: {
      data_type: 'historical',
      fetched_at: '2025-08-22T12:00:00Z',
      cache_hit: false,
      cache_ttl_seconds: 300,
      price_basis: 'adjusted_close',
      price_start_date: '2023-09-18',
      price_end_date: q.end_date,
      raw_price_rows: rows,
      aligned_price_rows: rows,
      dropped_price_rows: 0,
      forward_fill_limit: 3,
      assets: request.positions.map(({ ticker }) => ({
        ticker,
        observed_prices: rows,
        missing_prices: 0,
        filled_prices: 0,
        first_observed_date: '2023-09-18',
        last_observed_date: q.end_date,
      })),
    },
  });
  return a;
}

test('saving requires consent and a late result cannot reverse removal', () => {
  const db = storage();
  assert.equal(rememberAnalysis(db, api, request, response()), false);
  assert.equal(db.getItem(SNAPSHOT_KEY), null);
  assert.equal(rememberAnalysis(db, api, request, null, true), true);
  assert.deepEqual(restoreAnalysis(db, api, request), {
    enabled: true,
    snapshot: null,
  });
  assert.equal(rememberAnalysis(db, api, request, response()), true);
  db.removeItem(SNAPSHOT_KEY);
  assert.equal(rememberAnalysis(db, api, request, response()), false);
  assert.deepEqual(restoreAnalysis(db, api, request), {
    enabled: false,
    snapshot: null,
  });
});

test('historical results preserve null correlations and original provenance without request timing', () => {
  const db = storage();
  const result = response();
  result.correlation.matrix[0][0] = null;
  assert.equal(rememberAnalysis(db, api, request, result, true), true);
  const { snapshot } = restoreAnalysis(db, api, request);
  assert.ok(snapshot.savedAt > 0);
  assert.ok(!db.getItem(SNAPSHOT_KEY).includes('requestTiming'));
  assert.deepEqual(result.data_quality.requestTiming, { requestMs: 10 });
  delete result.data_quality.requestTiming;
  assert.deepEqual(snapshot.analysis, result);
});

test('only restore exact ordered holdings, settings and API with a valid input draft', () => {
  const db = storage();
  rememberAnalysis(db, api, request, response(), true);
  const { positions } = request;
  for (const input of [
    null,
    { ...request, positions: [] },
    { ...request, positions: [...positions].reverse() },
    {
      ...request,
      positions: positions.map((p, i) => (i ? p : { ...p, initial_value: 25 })),
    },
    {
      ...request,
      positions: positions.map((p, i) => (i ? p : { ...p, ticker: 'QQQ' })),
    },
    {
      ...request,
      positions: positions.map((p, i) => ({
        ...p,
        weight: i === 0 ? 0.21 : i === 1 ? 0.19 : p.weight,
      })),
    },
    { ...request, lookback_years: 1 },
    { ...request, risk_free_rate: 0.03 },
    { ...request, confidence_level: 0.99 },
  ])
    assert.equal(restoreAnalysis(db, api, input).snapshot, null);
  assert.equal(
    restoreAnalysis(db, 'https://other.invalid', request).snapshot,
    null,
  );
});

test('demo, synthetic and missing provenance cannot displace a good result', () => {
  const db = storage();
  rememberAnalysis(db, api, request, response(), true);
  const before = db.getItem(SNAPSHOT_KEY);
  const example = response();
  example.data_quality.provenance.data_type = 'synthetic';
  assert.equal(rememberAnalysis(db, api, request, example), false);
  delete example.data_quality.provenance;
  assert.equal(rememberAnalysis(db, api, request, example), false);
  assert.equal(rememberAnalysis(db, api, request, DEMO_ANALYSIS), false);
  assert.equal(db.getItem(SNAPSHOT_KEY), before);
});

test('unsupported, mismatched and malformed local data cannot reach charts', () => {
  const db = storage();
  rememberAnalysis(db, api, request, response(), true);
  const before = db.getItem(SNAPSHOT_KEY);
  for (const corrupt of [
    (v) => v.version++,
    (v) => (v.savedAt = Date.now() + 1e6),
    (v) => (v.analysis.risk_contributions[0].weight = 1),
    (v) => (v.analysis.data_quality.provenance.data_type = 'synthetic'),
    (v) => (v.analysis.data_quality.provenance.cached_tickers = 'not an array'),
    (v) => (v.analysis.factor_exposure.rolling_beta = {}),
    (v) => (v.analysis.metrics.var = '0.2'),
    (v) => v.analysis.performance.pop(),
    (v) => v.analysis.correlation.matrix[0].pop(),
    (v) => (v.analysis.drawdown.series[0].date = 'invalid'),
    (v) => delete v.analysis.risk_flags,
    (v) => delete v.analysis.data_quality,
  ]) {
    const mutated = JSON.parse(before);
    corrupt(mutated);
    db.setItem(SNAPSHOT_KEY, JSON.stringify(mutated));
    assert.equal(restoreAnalysis(db, api, request).snapshot, null);
  }
  db.setItem(SNAPSHOT_KEY, '{');
  assert.equal(restoreAnalysis(db, api, request).snapshot, null);
});

test('blocked reads and quota errors leave the in-memory result intact', () => {
  const denied = () => {
    throw new Error('storage unavailable');
  };
  const db = { getItem: denied, setItem: denied };
  assert.deepEqual(restoreAnalysis(db, api, request), {
    enabled: false,
    snapshot: null,
  });
  const result = response();
  const before = structuredClone(result);
  assert.equal(rememberAnalysis(db, api, request, result, true), false);
  assert.equal(rememberAnalysis(db, api, request, result), false);
  assert.deepEqual(result, before);
});

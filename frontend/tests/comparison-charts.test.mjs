import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('comparison charts display only available series and preserve signed contributions', async (t) => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const vite = await createServer({
    root,
    configFile: false,
    resolve: { alias: { '@': root } },
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
  });
  t.after(() => vite.close());
  const { ComparisonChart, ComparisonContributions } = await vite.ssrLoadModule(
    '/components/ComparisonCharts.tsx',
  );
  const result = {
    benchmark_available: false,
    series: [
      { date: '2025-02-12', return_a: 0.04, return_b: 0, return_spy: null },
    ],
    contributions: [
      {
        ticker: 'BOND',
        weight_a: 0.1,
        weight_b: 0,
        risk_a: -0.25,
        risk_b: null,
      },
      { ticker: 'EQ', weight_a: 0.9, weight_b: 1, risk_a: 1.25, risk_b: null },
    ],
  };
  const render = (component) =>
    renderToStaticMarkup(createElement(component, { result }));
  const returns = render(ComparisonChart);
  assert.match(returns, /SPY unavailable/);
  assert.match(returns, />4\.00%</);
  assert.match(returns, />0\.00%</);
  assert.doesNotMatch(returns, /NaN|Infinity/);
  result.benchmark_available = true;
  result.series[0].return_spy = -0.03;
  const withSpy = render(ComparisonChart);
  assert.match(withSpy, /SPY benchmark/);
  assert.match(withSpy, />-3\.00%</);

  const table = render(ComparisonContributions);
  assert.match(table, />-25\.00%</);
  assert.match(table, />125\.00%</);
  assert.match(table, />N\/A</);
  assert.match(table, /aria-label="Unavailable"/);
  assert.match(table, /aria-label="0\.00%"/);
  assert.doesNotMatch(table, /NaN|Infinity|width:-/);
});

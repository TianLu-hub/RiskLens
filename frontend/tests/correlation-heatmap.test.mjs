import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

await test('the heatmap distinguishes undefined cells from real zero correlation', async (t) => {
  // Load the actual TSX component without opening a server or watching files.
  const root = fileURLToPath(new URL('..', import.meta.url));
  const vite = await createServer({
    root,
    configFile: false,
    resolve: { alias: { '@': root } },
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
  });
  t.after(() => vite.close());
  const { CorrelationHeatmap } = await vite.ssrLoadModule(
    '/components/CorrelationHeatmap.tsx',
  );
  const render = (correlation) =>
    renderToStaticMarkup(
      createElement(CorrelationHeatmap, { analysis: { correlation } }),
    );

  const flat = render({
    tickers: ['FLAT'],
    matrix: [[null]],
    highest_correlations: [],
  });
  assert.match(flat, />N\/A</);
  assert.match(flat, /aria-label="FLAT \/ FLAT: Unavailable"/);
  assert.match(flat, /daily returns were constant/);
  assert.match(flat, /No pairs to rank/);

  const uncorrelated = render({
    tickers: ['SPY', 'AAPL'],
    matrix: [
      [1, 0],
      [0, 1],
    ],
    highest_correlations: [{ asset_1: 'SPY', asset_2: 'AAPL', correlation: 0 }],
  });
  assert.match(uncorrelated, /aria-label="SPY \/ AAPL: 0\.000"/);
  assert.match(uncorrelated, />0\.00</);
  assert.doesNotMatch(uncorrelated, /N\/A|No pairs to rank/);
});

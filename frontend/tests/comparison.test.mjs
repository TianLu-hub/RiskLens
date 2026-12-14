import assert from 'node:assert/strict';
import test from 'node:test';
import {
  changeTone,
  comparisonSummary,
  displayCompared,
} from '../lib/comparison.ts';

test('comparison distinguishes percentage points, ratios, and unavailable deltas', () => {
  assert.equal(displayCompared(-0.14), '-14.00%');
  assert.equal(displayCompared(0.021, false, true), '+2.10 pp');
  assert.equal(displayCompared(-0.000001, false, true), '0.00 pp');
  assert.equal(displayCompared(0.12, true, true), '+0.12');
  assert.equal(displayCompared(null, true, true), 'N/A');
});

test('a smaller loss and a less negative drawdown have opposite numerical directions', () => {
  assert.equal(changeTone(-0.02, 'lower'), 'text-emerald-300');
  assert.equal(changeTone(0.02, 'higher'), 'text-emerald-300');
  assert.equal(changeTone(0.02, 'lower'), 'text-red-300');
  assert.equal(changeTone(0.02, 'neutral', true), 'text-muted-foreground');
  assert.equal(changeTone(0.00001, 'lower'), 'text-muted-foreground');
  assert.equal(changeTone(null, 'higher', true), 'text-muted-foreground');
});

test('summary in each language only states changes visible in the shared sample', () => {
  const metrics = {
    annualized_return: { delta: 0.02 },
    annualized_volatility: { delta: -0.01 },
    cvar: { delta: null },
  };
  assert.equal(
    comparisonSummary(metrics, 'en'),
    'Over the shared period, B had higher annualized return and lower volatility than A.',
  );
  assert.equal(
    comparisonSummary(metrics, 'zh'),
    '在共同样本期内，B 相比 A 的年化收益率更高，年化波动率更低。',
  );
  metrics.annualized_return.delta = 0.000001;
  metrics.annualized_volatility.delta = 0;
  assert.equal(comparisonSummary(metrics, 'en'), null);
  metrics.cvar.delta = 0;
  assert.match(comparisonSummary(metrics, 'zh'), /显示精度/);
});

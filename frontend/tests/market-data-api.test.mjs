import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { translate } from '../lib/translations.ts';

// Exercise the real client with controlled upstream responses and no network.
const originalUrl = process.env.NEXT_PUBLIC_API_URL;
process.env.NEXT_PUBLIC_API_URL = 'https://example.invalid/';
const source = await readFile(new URL('../lib/api.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
  },
});
const { analyzePortfolio, ApiError } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
);
if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL;
else process.env.NEXT_PUBLIC_API_URL = originalUrl;

const request = {
  positions: [{ ticker: 'SPY', weight: 1 }],
  lookback_years: 3,
  risk_free_rate: 0.04,
};

for (const errorCase of [
  {
    status: 503,
    code: 'MARKET_DATA_UNAVAILABLE',
    message: 'Market data is temporarily unavailable for SPY. Please try again.',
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

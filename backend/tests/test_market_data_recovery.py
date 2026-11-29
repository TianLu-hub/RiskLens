"""Swallowed Yahoo failures must not become invalid-ticker results."""

from datetime import datetime
from unittest.mock import Mock

import numpy as np
import pandas as pd
import pytest
from yfinance.exceptions import YFPricesMissingError, YFRateLimitError, YFTzMissingError

from app.data.market_data import (
    InvalidTickerError,
    MarketDataUnavailableError,
    YahooFinanceProvider,
)


@pytest.fixture
def yahoo(monkeypatch):
    batch = Mock(return_value=pd.DataFrame())
    # Fail closed: tests must supply recovery responses, never contact Yahoo.
    history = Mock(side_effect=AssertionError("Unexpected recovery request"))
    ticker = Mock(return_value=Mock(history=history))
    monkeypatch.setattr("app.data.market_data.yf.download", batch)
    monkeypatch.setattr("app.data.market_data.yf.Ticker", ticker)
    return batch, ticker, history


def prices(*, adjusted=True, tz=None):
    index = pd.bdate_range("2025-01-02", periods=70, tz=tz)
    fields = {"Close": np.linspace(200, 240, len(index))}
    if adjusted:
        fields["Adj Close"] = np.linspace(100, 120, len(index))
    return pd.DataFrame(fields, index=index)


def fetch(provider, tickers=None):
    return provider.get_adjusted_prices(
        tickers or ["SPY"], datetime(2025, 1, 1), datetime(2025, 6, 1)
    )


def test_swallowed_timeout_is_retryable_and_does_not_poison_cache(yahoo):
    batch, ticker, history = yahoo
    history.side_effect = TimeoutError("upstream request timed out")
    provider = YahooFinanceProvider()
    with pytest.raises(MarketDataUnavailableError, match="temporarily unavailable"):
        fetch(provider)
    assert not provider._cache
    batch.assert_called_once()
    assert batch.call_args.kwargs["timeout"] == 10
    ticker.assert_called_once_with("SPY")
    history.assert_called_once_with(
        start="2025-01-01",
        end="2025-06-01",
        period=None,
        auto_adjust=False,
        actions=False,
        timeout=10,
        raise_errors=True,
    )
    batch.return_value = prices()
    recovered = fetch(provider)
    assert recovered.provenance.cache_hit is False
    assert recovered.prices["SPY"].iloc[-1] == 120
    assert fetch(provider).provenance.cache_hit is True
    assert batch.call_count == 2
    assert history.call_count == 1


@pytest.mark.parametrize(
    "error",
    [
        YFRateLimitError(),
        YFTzMissingError("SPY"),
        YFPricesMissingError("SPY", "(Yahoo status_code = 503)"),
        YFPricesMissingError("SPY", ""),
        YFPricesMissingError("SPY", '(Yahoo error = "Service unavailable")'),
        ValueError("malformed upstream JSON"),
    ],
    ids=["rate-limit", "timezone", "http-error", "ambiguous-missing", "outage", "json"],
)
def test_ambiguous_failures_never_claim_the_symbol_is_invalid(yahoo, error):
    _, _, history = yahoo
    history.side_effect = error
    provider = YahooFinanceProvider()
    with pytest.raises(MarketDataUnavailableError):
        fetch(provider)
    assert not provider._cache
    assert history.call_count == 1


@pytest.mark.parametrize(
    "detail",
    [
        '(1d 2025-01-01 -> 2025-06-01) (Yahoo error = "No data found, symbol may be delisted")',
        '(Yahoo error = "Symbol not found")',
    ],
)
def test_explicit_provider_no_history_keeps_no_history_error(yahoo, detail):
    _, ticker, history = yahoo
    history.side_effect = YFPricesMissingError("NOTREAL", detail)
    provider = YahooFinanceProvider()
    with pytest.raises(InvalidTickerError) as caught:
        fetch(provider, ["NOTREAL"])
    assert caught.value.tickers == ["NOTREAL"]
    assert "No usable price history" in str(caught.value)
    ticker.assert_called_once_with("NOTREAL")
    assert not provider._cache


@pytest.mark.parametrize(
    "retry", [None, pd.DataFrame(), prices().assign(**{"Adj Close": np.nan})]
)
def test_empty_recovery_without_explanation_is_upstream_failure(yahoo, retry):
    _, _, history = yahoo
    history.side_effect = None
    history.return_value = retry
    provider = YahooFinanceProvider()
    with pytest.raises(MarketDataUnavailableError):
        fetch(provider)
    assert not provider._cache
    assert history.call_count == 1


@pytest.mark.parametrize("failure_shape", ["missing-column", "nan-column"])
def test_only_missing_symbol_is_retried_and_local_dates_are_preserved(
    yahoo, failure_shape
):
    batch, ticker, history = yahoo
    raw = pd.concat({"AAPL": prices()}, axis=1).swaplevel(0, 1, axis=1)
    if failure_shape == "nan-column":
        raw[("Adj Close", "SPY")] = np.nan
    batch.return_value = raw
    original = raw.copy(deep=True)
    # Daily prices retain local trading dates, not UTC-shifted dates.
    history.side_effect = None
    history.return_value = prices(tz="Asia/Tokyo")
    provider = YahooFinanceProvider()
    result = fetch(provider, ["SPY", "AAPL"])
    ticker.assert_called_once_with("SPY")
    assert list(result.prices) == ["AAPL", "SPY"]
    assert result.prices.index.equals(prices().index)
    assert result.prices.iloc[-1].tolist() == [120, 120]
    assert result.source == "Yahoo Finance"
    assert result.provenance.data_type == "historical"
    assert result.provenance.price_basis == "adjusted_close"
    assert result.provenance.aligned_price_rows == 70
    assert all(asset.filled_prices == 0 for asset in result.provenance.assets)
    assert fetch(provider, ["AAPL", "SPY"]).provenance.cache_hit is True
    assert history.call_count == 1
    pd.testing.assert_frame_equal(batch.return_value, original)


@pytest.mark.parametrize("adjusted", [True, False])
def test_whole_empty_batch_recovers_without_changing_price_basis(yahoo, adjusted):
    _, _, history = yahoo
    history.side_effect = None
    history.return_value = prices(adjusted=adjusted)
    result = fetch(YahooFinanceProvider())
    assert result.prices.iloc[-1, 0] == (120 if adjusted else 240)
    assert result.provenance.price_basis == (
        "adjusted_close" if adjusted else "unadjusted_close"
    )
    assert (
        any("unadjusted Close was used" in note for note in result.warnings)
        is not adjusted
    )


def test_recovery_does_not_silently_mix_adjusted_and_unadjusted_prices(yahoo):
    batch, _, history = yahoo
    batch.return_value = pd.concat({"AAPL": prices()}, axis=1).swaplevel(0, 1, axis=1)
    history.side_effect = None
    history.return_value = prices(adjusted=False)
    provider = YahooFinanceProvider()
    with pytest.raises(MarketDataUnavailableError, match="inconsistent adjusted"):
        fetch(provider, ["AAPL", "SPY"])
    assert not provider._cache


def test_recovered_prices_still_pass_existing_validation(yahoo):
    _, _, history = yahoo
    invalid = prices()
    invalid.iloc[10, invalid.columns.get_loc("Adj Close")] = 0
    history.side_effect = None
    history.return_value = invalid
    provider = YahooFinanceProvider()
    with pytest.raises(MarketDataUnavailableError, match="strictly positive"):
        fetch(provider)
    assert not provider._cache


def test_recovery_stops_after_first_transport_failure(yahoo):
    _, ticker, history = yahoo
    history.side_effect = TimeoutError("upstream timed out")
    with pytest.raises(MarketDataUnavailableError):
        fetch(YahooFinanceProvider(), ["AAPL", "MSFT", "NVDA", "SPY", "TLT"])
    assert ticker.call_count == 1
    assert history.call_count == 1


def test_large_unavailable_batch_does_not_trigger_unbounded_recovery(yahoo):
    batch, ticker, _ = yahoo
    provider = YahooFinanceProvider()
    with pytest.raises(MarketDataUnavailableError, match="incomplete histories"):
        fetch(provider, ["AAPL", "MSFT", "NVDA", "SPY", "TLT", "IEF"])
    batch.assert_called_once()
    ticker.assert_not_called()
    assert not provider._cache

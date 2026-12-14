"""Per-security cache reuse must preserve freshly aligned portfolio analytics."""

from datetime import UTC, datetime, timedelta
from unittest.mock import Mock

import numpy as np
import pandas as pd
import pytest

from app.data.market_data import (
    InsufficientHistoryError,
    MarketDataUnavailableError,
    YahooFinanceProvider,
)
from app.models.portfolio import AnalyzeRequest
from app.services import analyze_portfolio

START, END = datetime(2025, 1, 1), datetime(2025, 6, 1)


def fetch(provider, *tickers):
    return provider.get_adjusted_prices(list(tickers), START, END)


@pytest.fixture
def yahoo(monkeypatch):
    days = pd.bdate_range(START, periods=100)
    day = np.arange(len(days))
    # Differing IPO dates, trailing gaps and separate trading calendars mean
    # caching an aligned series would permanently lose or invent observations.
    quotes = {
        "SPY": pd.Series(100 + day + np.sin(day), index=days),
        "IPO": pd.Series(200 - day * 0.2 + np.cos(day), index=days).iloc[22:-4],
        "ETF": pd.Series(50 + day * 0.1 + np.sin(day * 0.5), index=days).drop(
            days[[7, 10, 45, 46, 47, 48, 49]]
        ),
        "SHORT": pd.Series(100 + day, index=days).iloc[-30:],
    }

    def download(tickers, **kwargs):
        return pd.concat(
            {("Adj Close", ticker): quotes[ticker] for ticker in tickers}, axis=1
        )

    batch = Mock(side_effect=download)
    monkeypatch.setattr("app.data.market_data.yf.download", batch)
    return batch


def test_subset_restores_own_calendar_and_adding_only_fetches_new_tickers(yahoo):
    provider = YahooFinanceProvider()
    original = fetch(provider, "SPY", "IPO")
    extended = fetch(provider, "spy", " ETF ", "IPO")
    subset = fetch(provider, "SPY", "ETF")
    solo = fetch(provider, "IPO")
    assert [call.args[0] for call in yahoo.call_args_list] == [["IPO", "SPY"], ["ETF"]]
    assert original.provenance.cached_tickers == []
    assert not extended.provenance.cache_hit
    assert extended.provenance.cached_tickers == ["IPO", "SPY"]
    assert extended.provenance.fetched_tickers == ["ETF"]
    assert subset.provenance.cache_hit
    assert subset.provenance.cached_tickers == ["ETF", "SPY"]
    assert subset.provenance.fetched_tickers == []
    assert subset.prices.index[0] < original.prices.index[0]
    assert solo.prices.index[-1] < original.prices.index[-1]
    for result in (extended, subset, solo):
        fresh = fetch(YahooFinanceProvider(), *result.prices.columns)
        pd.testing.assert_frame_equal(result.prices, fresh.prices, check_freq=False)
        assert result.warnings == fresh.warnings
        assert result.provenance.assets == fresh.provenance.assets
        assert result.provenance.raw_price_rows == fresh.provenance.raw_price_rows


def test_recombined_portfolio_matches_uncached_risk_results(yahoo):
    def request(*tickers):
        return AnalyzeRequest(
            positions=[
                {"ticker": ticker, "weight": 1 / len(tickers)} for ticker in tickers
            ]
        )

    provider = YahooFinanceProvider()
    analyze_portfolio(request("SPY", "IPO"), provider)
    combined = request("ETF", "SPY")
    reused = analyze_portfolio(combined, provider)
    assert yahoo.call_args.args[0] == ["ETF"]
    fresh = analyze_portfolio(combined, YahooFinanceProvider())
    exclude = {"data_quality": {"provenance"}}
    assert reused.model_dump(exclude=exclude) == fresh.model_dump(exclude=exclude)


def test_partial_hits_report_oldest_time_without_renewing_other_symbols(
    monkeypatch, yahoo
):
    class Clock(datetime):
        current = datetime(2025, 6, 1, tzinfo=UTC)

        @classmethod
        def now(cls, tz=None):
            return cls.current

    monkeypatch.setattr("app.data.market_data.datetime", Clock)
    provider = YahooFinanceProvider()
    initial = fetch(provider, "SPY")
    Clock.current += timedelta(minutes=5)
    partial = fetch(provider, "ETF", "SPY")
    assert partial.provenance.fetched_at == initial.provenance.fetched_at
    assert partial.provenance.cached_tickers == ["SPY"]
    etf_time = Clock.current
    Clock.current += timedelta(minutes=10)
    reloaded = fetch(provider, "ETF", "SPY")
    assert yahoo.call_args.args[0] == ["SPY"]
    assert reloaded.provenance.cached_tickers == ["ETF"]
    assert reloaded.provenance.fetched_at == etf_time
    assert fetch(provider, "SPY").provenance.fetched_at == Clock.current


def test_date_windows_and_capacity_are_per_symbol(yahoo):
    provider = YahooFinanceProvider(max_cache_entries=2)
    fetch(provider, "SPY", "ETF")
    fetch(provider, "ETF")
    fetch(provider, "IPO")
    assert fetch(provider, "ETF", "IPO").provenance.cache_hit
    assert fetch(provider, "SPY", "ETF").provenance.fetched_tickers == ["SPY"]
    for start, end in (
        (START - timedelta(days=1), END),
        (START, END + timedelta(days=1)),
    ):
        assert not provider.get_adjusted_prices(
            ["SPY"], start, end
        ).provenance.cache_hit
    assert yahoo.call_count == 5
    assert len(provider._cache) == 2


def test_failed_alignment_and_invalid_extension_leave_cached_history_intact(yahoo):
    provider = YahooFinanceProvider(max_cache_entries=1)
    original = fetch(provider, "SPY")
    with pytest.raises(InsufficientHistoryError):
        fetch(provider, "SPY", "SHORT")
    yahoo.side_effect = None
    yahoo.return_value = pd.DataFrame({"Adj Close": 0}, index=original.prices.index)
    with pytest.raises(MarketDataUnavailableError, match="strictly positive"):
        fetch(provider, "SPY", "ETF")
    assert fetch(provider, "SPY").provenance.cache_hit
    assert yahoo.call_count == 3


def test_incompatible_cached_basis_requires_fresh_consistent_batch(yahoo):
    provider = YahooFinanceProvider()
    old = fetch(provider, "SPY")
    yahoo.side_effect = [
        pd.DataFrame({"Close": 50.0}, index=old.prices.index),
        pd.DataFrame(
            {("Adj Close", "SPY"): 101.0, ("Adj Close", "ETF"): 48.0},
            index=old.prices.index,
        ),
    ]
    fresh = fetch(provider, "SPY", "ETF")
    assert [call.args[0] for call in yahoo.call_args_list] == [
        ["SPY"],
        ["ETF"],
        ["ETF", "SPY"],
    ]
    assert fresh.provenance.price_basis == "adjusted_close"
    assert fresh.provenance.cached_tickers == []
    assert fresh.provenance.fetched_tickers == ["ETF", "SPY"]
    assert fresh.prices.iloc[0].to_dict() == {"SPY": 101.0, "ETF": 48.0}


def test_different_local_quote_times_do_not_double_count_a_day(yahoo):
    provider = YahooFinanceProvider()
    spy = fetch(provider, "SPY")
    yahoo.side_effect = None
    yahoo.return_value = pd.DataFrame(
        {"Adj Close": 80.0}, index=spy.prices.index + timedelta(hours=16)
    )
    combined = fetch(provider, "ETF", "SPY")
    assert combined.prices.index.equals(spy.prices.index)
    assert combined.provenance.raw_price_rows == len(spy.prices)
    assert all(asset.filled_prices == 0 for asset in combined.provenance.assets)


def test_duplicate_ticker_columns_cannot_overwrite_valid_cached_prices(yahoo):
    provider = YahooFinanceProvider()
    original = fetch(provider, "SPY")
    yahoo.side_effect = None
    yahoo.return_value = pd.DataFrame(
        {("Adj Close", "ETF"): 10.0, ("Adj Close", "etf"): 20.0},
        index=original.prices.index,
    )
    with pytest.raises(MarketDataUnavailableError):
        fetch(provider, "SPY", "ETF")
    assert fetch(provider, "SPY").provenance.cache_hit
    assert len(provider._cache) == 1

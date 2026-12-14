"""Concurrent Yahoo requests must not duplicate work or mix price histories."""

from concurrent.futures import Future, ThreadPoolExecutor
from datetime import datetime
from threading import Event
from unittest.mock import Mock

import pandas as pd
import pytest

from app.data import market_data
from app.data.market_data import MarketDataUnavailableError, YahooFinanceProvider

START, END = datetime(2025, 1, 1), datetime(2025, 6, 1)


def fetch(provider, *tickers):
    return provider.get_adjusted_prices(list(tickers), START, END)


def prices(tickers):
    return pd.DataFrame(
        {("Adj Close", ticker): 100.0 + i for i, ticker in enumerate(tickers)},
        index=pd.bdate_range(START, periods=70),
    )


@pytest.mark.parametrize("failure", [False, True])
def test_equivalent_misses_share_one_download_and_allow_retry(monkeypatch, failure):
    waiting = Event()

    class ObservedFuture(Future):
        def result(self, timeout=None):
            waiting.set()
            return super().result(timeout)

    def download(tickers, **kwargs):
        # Hold the download until another caller has joined the same request.
        assert waiting.wait(5)
        if failure:
            raise TimeoutError
        return prices(tickers)

    batch = Mock(side_effect=download)
    monkeypatch.setattr(market_data, "Future", ObservedFuture)
    monkeypatch.setattr(market_data.yf, "download", batch)
    provider = YahooFinanceProvider()
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(fetch, provider, "SPY", "AAPL")
        second = pool.submit(fetch, provider, " aapl ", "spy")
        if failure:
            for request in (first, second):
                with pytest.raises(MarketDataUnavailableError):
                    request.result(timeout=6)
            assert waiting.is_set()
            batch.assert_called_once()
            batch.side_effect = None
            batch.return_value = prices(["AAPL", "SPY"])
            assert fetch(provider, "AAPL", "SPY").provenance.cache_hit is False
            assert batch.call_count == 2
            return

        a, b = first.result(timeout=6), second.result(timeout=6)
    assert a.provenance == b.provenance
    assert not a.provenance.cache_hit
    a.prices.iloc[0, 0] = -1
    a.warnings.clear()
    a.provenance.assets[0].observed_prices = 0
    cached = fetch(provider, "AAPL", "SPY")
    assert cached.provenance.cache_hit
    assert cached.provenance.fetched_at == b.provenance.fetched_at
    for snapshot in (b, cached):
        assert snapshot.prices.iloc[0, 0] == 100
        assert snapshot.warnings
        assert snapshot.provenance.assets[0].observed_prices == 70
    batch.assert_called_once()


@pytest.mark.parametrize("recovery", [False, True])
def test_busy_yahoo_does_not_block_cache_or_mix_providers(monkeypatch, recovery):
    entered, release = Event(), Event()

    def hold_request():
        entered.set()
        assert release.wait(5)
        return prices(["SPY"])

    def download(tickers, **kwargs):
        if tickers == ["SPY"]:
            return pd.DataFrame() if recovery else hold_request()
        return prices(tickers)

    monkeypatch.setattr(market_data.yf, "download", download)
    ticker = Mock()
    ticker.return_value.history.side_effect = lambda **kwargs: hold_request()
    monkeypatch.setattr(market_data.yf, "Ticker", ticker)
    # Expire waits immediately to test both timeout paths without sleeps.
    monkeypatch.setattr(market_data, "_YAHOO_WAIT_SECONDS", 0)
    monkeypatch.setattr(market_data, "_SHARED_FETCH_WAIT_SECONDS", 0)
    provider = YahooFinanceProvider()
    other = YahooFinanceProvider()
    fetch(provider, "AAPL")
    with ThreadPoolExecutor(max_workers=1) as pool:
        owner = pool.submit(fetch, provider, "SPY")
        try:
            assert entered.wait(5)
            assert fetch(provider, "AAPL").provenance.cache_hit
            for instance, ticker_name in ((provider, "SPY"), (other, "MSFT")):
                with pytest.raises(MarketDataUnavailableError):
                    fetch(instance, ticker_name)
        finally:
            release.set()
        assert list(owner.result(timeout=5).prices) == ["SPY"]
    assert fetch(provider, "SPY").provenance.cache_hit
    assert list(fetch(other, "MSFT").prices) == ["MSFT"]

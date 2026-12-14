"""Offline contract and numerical checks for the side-by-side comparison API."""

from datetime import datetime

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.data.market_data import (
    MarketDataProvider,
    MarketDataUnavailableError,
    PriceHistory,
    get_market_data_provider,
)
from app.main import app


def positions(**weights):
    return [{"ticker": ticker, "weight": weight} for ticker, weight in weights.items()]


class ComparisonProvider(MarketDataProvider):
    """TLT begins later, so separately loaded portfolios would have unequal samples."""

    def __init__(self):
        t = np.arange(140)
        daily = pd.DataFrame(
            {
                "AAPL": 0.0008 + 0.016 * np.sin(t),
                "NVDA": 0.001 + 0.028 * np.cos(t / 2),
                "TLT": 0.0002 - 0.008 * np.sin(t / 3),
                "SPY": 0.0004 + 0.012 * np.sin(t + 0.3),
                "FLAT": 0.0,
            },
            index=pd.bdate_range("2024-01-02", periods=len(t)),
        )
        self.prices = 100 * (1 + daily).cumprod()
        self.prices.loc[self.prices.index[:30], "TLT"] = np.nan
        self.calls = []

    def get_adjusted_prices(
        self, tickers: list[str], start: datetime, end: datetime
    ) -> PriceHistory:
        self.calls.append(tickers.copy())
        if any(symbol not in self.prices for symbol in tickers):
            raise MarketDataUnavailableError("Requested history unavailable")
        # Providers may use an order different from either input portfolio.
        frame = self.prices[sorted(tickers, reverse=True)].dropna()
        return PriceHistory(frame, "Synthetic test", ["Fixture warning"])


@pytest.fixture
def provider(monkeypatch):
    offline = ComparisonProvider()
    monkeypatch.setitem(
        app.dependency_overrides, get_market_data_provider, lambda: offline
    )
    return offline


def compare(**overrides):
    payload = {
        "positions_a": positions(NVDA=0.4, AAPL=0.6),
        "positions_b": positions(AAPL=0.35, TLT=0.65),
        "lookback_years": 3,
        "risk_free_rate": 0.025,
    }
    return TestClient(app).post("/portfolio/compare", json=payload | overrides)


def test_common_sample_and_independent_calculations(provider):
    response = compare(positions_a=positions(NVDA=0.4, aapl=0.6, UNUSED=0))
    assert response.status_code == 200, response.text
    assert "market;dur=" in response.headers["server-timing"]
    assert len(provider.calls) == 1
    assert sorted(provider.calls[0]) == ["AAPL", "NVDA", "SPY", "TLT"]
    report = response.json()
    assert report["risk_free_rate"] == 0.025
    assert report["confidence_level"] == 0.95
    quality = report["data_quality"]
    assert quality["source"] == "Synthetic test"
    assert "Fixture warning" in quality["warnings"]
    assert any("shorter" in warning for warning in quality["warnings"])

    # Restrict prices before computing returns, including the SPY baseline.
    returns = provider.prices.dropna().pct_change(fill_method=None).iloc[1:]
    dates = returns.index.strftime("%Y-%m-%d").tolist()
    series = pd.DataFrame(report["series"])
    assert series.date.tolist() == dates
    assert quality["start_date"] == dates[0] and quality["end_date"] == dates[-1]
    assert quality["observations"] == len(dates) == 109
    assert quality["requested_lookback_years"] == 3
    assert report["benchmark_available"]
    np.testing.assert_allclose(series.return_spy, (1 + returns.SPY).cumprod() - 1)

    contributions = {row["ticker"]: row for row in report["contributions"]}
    assert "SPY" not in contributions
    for side, allocation in [
        ("a", {"NVDA": 0.4, "AAPL": 0.6}),
        ("b", {"AAPL": 0.35, "TLT": 0.65}),
    ]:
        daily = sum(returns[k] * w for k, w in allocation.items())
        wealth = np.cumprod(1 + daily.to_numpy())
        underwater = wealth / np.maximum.accumulate(np.r_[1.0, wealth])[1:] - 1
        np.testing.assert_allclose(series[f"return_{side}"], wealth - 1, atol=1e-12)
        np.testing.assert_allclose(series[f"drawdown_{side}"], underwater, atol=1e-12)

        annual = wealth[-1] ** (252 / len(wealth)) - 1
        volatility = daily.std(ddof=1) * np.sqrt(252)
        cutoff = np.quantile(daily, 0.05)
        expected = {
            "annualized_return": annual,
            "annualized_volatility": volatility,
            "sharpe_ratio": (annual - 0.025) / volatility,
            "var": -cutoff,
            "cvar": -daily[daily <= cutoff].mean(),
            "max_drawdown": underwater.min(),
            "market_beta": daily.cov(returns.SPY) / returns.SPY.var(),
        }
        for key, value in expected.items():
            metric = report["metrics"][key]
            assert metric[side] == pytest.approx(value)
            assert metric["delta"] == pytest.approx(metric["b"] - metric["a"])

        for ticker in ("NVDA", "AAPL", "TLT"):
            weight = allocation.get(ticker, 0)
            assert contributions[ticker][f"weight_{side}"] == weight
            assert contributions[ticker][f"risk_{side}"] == pytest.approx(
                weight * returns[ticker].cov(daily) / daily.var()
            )
        total = sum(row[f"risk_{side}"] for row in contributions.values())
        assert total == pytest.approx(1.0)


def test_equal_portfolios_share_held_spy_and_have_zero_deltas(provider):
    same = positions(SPY=1)
    report = compare(positions_a=same, positions_b=same, lookback_years=1).json()
    assert provider.calls == [["SPY"]]
    assert report["metrics"]["market_beta"]["a"] == pytest.approx(1.0)
    assert all(row["delta"] == pytest.approx(0) for row in report["metrics"].values())
    assert all(row["impact"]["delta"] == 0 for row in report["scenarios"])


def test_hypothetical_shocks_share_inputs_and_disclose_fallbacks(provider):
    report = compare(lookback_years=5).json()
    assert report["data_quality"]["requested_lookback_years"] == 5
    scenarios = {s["name"]: s for s in report["scenarios"]}
    expected = {
        "2008-style Crisis": (-0.35, -0.30, -150),
        "COVID-style Crash": (-0.30, -0.20, -100),
        "Tech Selloff": (-0.10, -0.25, 50),
        "Rates +100 bps": (0, 0, 100),
    }
    assert scenarios.keys() == expected.keys()
    for name, (market, tech, bps) in expected.items():
        row = scenarios[name]
        assert row["scenario_classification"] == "hypothetical"
        assert (row["market_shock"], row["tech_shock"], row["rates_shock_bps"]) == (
            market,
            tech,
            bps,
        )
        # A contains two technology stocks. B replaces 65% of that exposure with TLT.
        a = market + tech
        b = 0.35 * a - 0.65 * 16 * bps / 10_000
        assert row["impact"] == pytest.approx({"a": a, "b": b, "delta": b - a})
        ids = [item["id"] for item in row["assumptions"]]
        assert "duration_TLT" in ids and len(ids) == len(set(ids))
        if not tech:
            assert ids == ["duration_TLT"]
        assert all(
            item["source_type"] == "fallback_modeling_assumption"
            for item in row["assumptions"]
        )


def test_only_an_optional_benchmark_can_be_omitted(provider):
    del provider.prices["SPY"]
    response = compare()
    assert response.status_code == 200
    report = response.json()
    assert not report["benchmark_available"]
    assert all(point["return_spy"] is None for point in report["series"])
    assert report["metrics"]["market_beta"] == dict(a=None, b=None, delta=None)
    assert "SPY" in " ".join(report["data_quality"]["warnings"])
    assert report["metrics"]["annualized_return"]["a"] is not None
    assert compare(positions_b=positions(SPY=1)).status_code == 503


def test_flat_asset_and_benchmark_preserve_genuine_zeros(provider):
    provider.prices["SPY"] = 100.0
    report = compare(positions_a=positions(FLAT=1)).json()
    assert report["metrics"]["sharpe_ratio"]["a"] is None
    assert report["metrics"]["sharpe_ratio"]["delta"] is None
    assert report["metrics"]["annualized_volatility"]["a"] == 0
    assert report["metrics"]["market_beta"] == dict(a=None, b=None, delta=None)
    assert report["benchmark_available"]
    assert all(point["return_spy"] == 0 for point in report["series"])
    rows = {row["ticker"]: row for row in report["contributions"]}
    assert rows["FLAT"]["risk_a"] is None
    assert rows["TLT"]["risk_a"] == 0


def test_reject_too_short_common_sample(provider):
    provider.prices = provider.prices.iloc[:89]
    response = compare()
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "INSUFFICIENT_HISTORY"


def test_bad_held_price_cannot_be_masked_by_benchmark_fallback(provider):
    provider.prices.iloc[-1, provider.prices.columns.get_loc("NVDA")] = 0.0
    response = compare()
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "MARKET_DATA_UNAVAILABLE"


@pytest.mark.parametrize(
    "invalid",
    [
        {"positions_a": []},
        {"positions_b": positions(MSFT=0.7)},
        {"positions_a": positions(AAPL=0.3, aapl=0.7)},
        {"positions_b": positions(AAPL=-0.1, TLT=1.1)},
        {"positions_a": positions(SPY=True)},
        {"lookback_years": 2},
        {"lookback_years": True},
        {"risk_free_rate": 0.8},
        {"risk_free_rate": False},
        {"confidence_level": 0.99},
    ],
)
def test_invalid_inputs_do_not_fetch_history(invalid, provider):
    assert compare(**invalid).status_code == 422
    assert not provider.calls

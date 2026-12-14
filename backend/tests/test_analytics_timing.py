"""Time market and analytics stages without changing the financial API contract."""

from unittest.mock import Mock

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.api import analytics
from app.data.market_data import (
    MarketDataProvider,
    MarketDataUnavailableError,
    PriceHistory,
    get_market_data_provider,
)
from app.main import app


@pytest.fixture
def provider():
    mock = Mock(spec=MarketDataProvider)
    app.dependency_overrides[get_market_data_provider] = lambda: mock
    try:
        yield mock
    finally:
        app.dependency_overrides.pop(get_market_data_provider)


def _prices(ticker):
    days = pd.bdate_range("2023-03-01", periods=520)
    values = 120 + np.sin(np.arange(len(days)) / 5)
    return PriceHistory(pd.DataFrame({ticker: values}, index=days), "Test", [])


def test_request_timing_includes_separate_benchmark_and_resets(provider, monkeypatch):
    provider.get_adjusted_prices.side_effect = [
        _prices("AAPL"),
        _prices("SPY"),
        _prices("SPY"),
    ]
    ticks = iter([0, 1, 3, 4, 5, 6, 10, 11, 12, 14])
    monkeypatch.setattr(analytics, "perf_counter", lambda: next(ticks))
    with TestClient(app) as client:
        for symbol, expected in [("AAPL", 3000), ("SPY", 1000)]:
            response = client.post(
                "/portfolio/analyze",
                json={"positions": [{"ticker": symbol, "weight": 1}]},
                headers={"Origin": "http://localhost:3000"},
            )
            assert response.status_code == 200
            assert response.headers["server-timing"] == (
                f"market;dur={expected:.2f}, analytics;dur=3000.00"
            )
            assert "Server-Timing" in response.headers["access-control-expose-headers"]
            assert "requestTiming" not in response.json()["data_quality"]
        assert "server-timing" not in client.get("/health").headers


@pytest.mark.parametrize(
    "endpoint", ["analyze", "optimize", "backtest", "var-backtest"]
)
def test_provider_failure_keeps_typed_error_and_timing(endpoint, provider, monkeypatch):
    provider.get_adjusted_prices.side_effect = MarketDataUnavailableError("Try later")
    ticks = iter([0, 0, 0.75, 1])
    monkeypatch.setattr(analytics, "perf_counter", lambda: next(ticks))
    response = TestClient(app).post(
        f"/portfolio/{endpoint}",
        json={"positions": [{"ticker": "SPY", "weight": 1}]},
    )
    assert response.status_code == 503
    assert response.json()["detail"] == {
        "code": "MARKET_DATA_UNAVAILABLE",
        "message": "Try later",
    }
    assert (
        response.headers["server-timing"] == "market;dur=750.00, analytics;dur=250.00"
    )

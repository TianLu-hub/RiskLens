"""Exercise provider failure classification through the real HTTP boundary."""

from unittest.mock import Mock

import pandas as pd
import pytest
from fastapi.testclient import TestClient
from yfinance.exceptions import YFPricesMissingError

from app.data.market_data import YahooFinanceProvider, get_market_data_provider
from app.main import app


@pytest.fixture
def client():
    provider = YahooFinanceProvider()
    app.dependency_overrides[get_market_data_provider] = lambda: provider
    try:
        with TestClient(app) as client:
            yield client
    finally:
        app.dependency_overrides.pop(get_market_data_provider, None)


def request_history(client, endpoint):
    if endpoint == "analyze":
        return client.post(
            "/portfolio/analyze",
            json={"positions": [{"ticker": "SPY", "weight": 1}]},
        )
    return client.get("/market/history/SPY")


@pytest.mark.parametrize("endpoint", ["analyze", "history"])
@pytest.mark.parametrize("failure", [TimeoutError("upstream timed out"), None])
def test_swallowed_download_failures_are_retryable_not_invalid_tickers(
    client, monkeypatch, endpoint, failure
):
    monkeypatch.setattr(
        "app.data.market_data.yf.download", Mock(return_value=pd.DataFrame())
    )
    history = Mock(return_value=pd.DataFrame(), side_effect=failure)
    monkeypatch.setattr(
        "app.data.market_data.yf.Ticker", Mock(return_value=Mock(history=history))
    )

    response = request_history(client, endpoint)

    assert response.status_code == 503
    assert "No usable price history" not in response.text
    assert "Please try again" in response.text
    if endpoint == "analyze":
        assert response.json()["detail"]["code"] == "MARKET_DATA_UNAVAILABLE"
    history.assert_called_once()


@pytest.mark.parametrize("endpoint, status", [("analyze", 422), ("history", 404)])
def test_confirmed_absent_history_keeps_distinct_client_error(
    client, monkeypatch, endpoint, status
):
    monkeypatch.setattr(
        "app.data.market_data.yf.download", Mock(return_value=pd.DataFrame())
    )
    history = Mock(
        side_effect=YFPricesMissingError(
            "SPY", '(Yahoo error = "No data found, symbol may be delisted")'
        )
    )
    monkeypatch.setattr(
        "app.data.market_data.yf.Ticker", Mock(return_value=Mock(history=history))
    )

    response = request_history(client, endpoint)

    assert response.status_code == status
    assert response.json()["detail"]["code"] == "INVALID_TICKER"
    assert response.json()["detail"]["tickers"] == ["SPY"]


def test_invalid_ticker_syntax_never_contacts_provider(client, monkeypatch):
    download = Mock(side_effect=AssertionError("Must not request malformed tickers"))
    monkeypatch.setattr("app.data.market_data.yf.download", download)

    response = client.post(
        "/portfolio/analyze",
        json={"positions": [{"ticker": "SPY!", "weight": 1}]},
    )

    assert response.status_code == 422
    download.assert_not_called()

"""Chronological out-of-sample backtest endpoint."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Response

from app.api.analytics import measured_analysis
from app.data.market_data import MarketDataProvider, get_market_data_provider
from app.models.backtest import BacktestRequest, BacktestResponse
from app.optimization.backtest import backtest_portfolio

router = APIRouter(tags=["backtest"])


@router.post("/portfolio/backtest", response_model=BacktestResponse)
def backtest(
    payload: BacktestRequest,
    response: Response,
    provider: MarketDataProvider = Depends(get_market_data_provider),
) -> BacktestResponse:
    """Return a walk-forward comparison; never mutate the user's portfolio."""

    with measured_analysis(response, provider) as timed:
        return backtest_portfolio(payload, timed)

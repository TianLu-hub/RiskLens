"""One-day historical VaR validation endpoint."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Response

from app.api.analytics import measured_analysis
from app.data.market_data import MarketDataProvider, get_market_data_provider
from app.models.var_backtest import VarBacktestRequest, VarBacktestResponse
from app.risk.var_backtest import backtest_var_portfolio

router = APIRouter(tags=["var-backtest"])


@router.post("/portfolio/var-backtest", response_model=VarBacktestResponse)
def var_backtest(
    payload: VarBacktestRequest,
    response: Response,
    provider: MarketDataProvider = Depends(get_market_data_provider),
) -> VarBacktestResponse:
    """Evaluate rolling historical VaR on subsequent daily portfolio returns."""

    with measured_analysis(response, provider) as timed:
        return backtest_var_portfolio(payload, timed)

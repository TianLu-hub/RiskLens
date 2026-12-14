"""Independent historical allocation-comparison endpoint."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Response

from app.api.analytics import measured_analysis
from app.data.market_data import MarketDataProvider, get_market_data_provider
from app.models.optimization import OptimizationResponse, OptimizeRequest
from app.optimization.service import optimize_portfolio

router = APIRouter(tags=["optimization"])


@router.post("/portfolio/optimize", response_model=OptimizationResponse)
def optimize(
    payload: OptimizeRequest,
    response: Response,
    provider: MarketDataProvider = Depends(get_market_data_provider),
) -> OptimizationResponse:
    """Compare, without applying, an optimized long-only allocation."""

    with measured_analysis(response, provider) as timed:
        return optimize_portfolio(payload, timed)

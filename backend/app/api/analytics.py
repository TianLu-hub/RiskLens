"""Request-local timings and error mapping for historical portfolio endpoints."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from time import perf_counter

from fastapi import HTTPException, Response

from app.data.market_data import (
    InsufficientHistoryError,
    InvalidTickerError,
    MarketDataProvider,
    MarketDataUnavailableError,
    PriceHistory,
)
from app.optimization.optimizer import OptimizationUnavailableError


class _TimedProvider(MarketDataProvider):
    """Measure all data calls, including cache lookups and separate benchmarks."""

    def __init__(self, provider: MarketDataProvider) -> None:
        self.provider = provider
        self.elapsed = 0.0

    def get_adjusted_prices(
        self, tickers: list[str], start: datetime, end: datetime
    ) -> PriceHistory:
        started = perf_counter()
        try:
            return self.provider.get_adjusted_prices(tickers, start, end)
        finally:
            self.elapsed += perf_counter() - started


@contextmanager
def measured_analysis(
    response: Response, provider: MarketDataProvider
) -> Iterator[MarketDataProvider]:
    """Time synchronous service work without changing the financial JSON payload."""
    timed = _TimedProvider(provider)
    started = perf_counter()

    def server_timing() -> str:
        # Calls are sequential. Exclude provider time from the rest of the service.
        analytics = max(0, perf_counter() - started - timed.elapsed)
        return f"market;dur={timed.elapsed * 1000:.2f}, analytics;dur={analytics * 1000:.2f}"

    try:
        yield timed
    except (
        InvalidTickerError,
        InsufficientHistoryError,
        MarketDataUnavailableError,
        OptimizationUnavailableError,
    ) as exc:
        status = 422
        detail: dict[str, object] = {"message": str(exc)}
        if isinstance(exc, InvalidTickerError):
            detail.update(code="INVALID_TICKER", tickers=exc.tickers)
        elif isinstance(exc, InsufficientHistoryError):
            detail["code"] = "INSUFFICIENT_HISTORY"
        elif isinstance(exc, MarketDataUnavailableError):
            status = 503
            detail["code"] = "MARKET_DATA_UNAVAILABLE"
        else:
            detail["code"] = "OPTIMIZATION_UNAVAILABLE"
        raise HTTPException(
            status_code=status,
            detail=detail,
            headers={"Server-Timing": server_timing()},
        ) from exc
    response.headers["Server-Timing"] = server_timing()

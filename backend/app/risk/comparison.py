"""Compare constant-weight portfolios on a single aligned price panel."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import numpy as np
import pandas as pd
from pydantic import ValidationError

from app.data.market_data import (
    InsufficientHistoryError,
    InvalidTickerError,
    MarketDataProvider,
    MarketDataUnavailableError,
    PriceHistory,
)
from app.data.validation import validated_provider_prices
from app.models.comparison import (
    ComparedValue,
    CompareRequest,
    CompareResponse,
    ComparisonContribution,
    ComparisonMetrics,
    ComparisonPoint,
    ComparisonScenario,
)
from app.models.portfolio import Position
from app.models.responses import DataQuality
from app.models.stress import StressTestRequest
from app.risk.contribution import volatility_risk_contributions
from app.risk.drawdown import drawdown_series, wealth_index
from app.risk.factors import MARKET_BENCHMARK, market_factor_regression
from app.risk.metrics import (
    annualized_covariance,
    annualized_geometric_return,
    daily_returns,
    portfolio_returns,
    portfolio_volatility,
    sharpe_ratio,
)
from app.risk.stress_engine import run_stress_test
from app.risk.var import historical_cvar, historical_var

CONFIDENCE = 0.95
UNUSABLE = "The provider returned unusable returns for comparison. Please try again."


def _common_history(
    provider: MarketDataProvider, tickers: list[str], years: int
) -> tuple[PriceHistory, pd.DataFrame]:
    """Align price levels before calculating returns, including the SPY baseline."""
    end = datetime.now(UTC)
    start = end - timedelta(days=int(years * 365.25) + 10)

    def fetch(symbols: list[str]) -> tuple[PriceHistory, pd.DataFrame]:
        history = provider.get_adjusted_prices(symbols, start, end)
        prices = validated_provider_prices(history.prices, symbols)
        if len(prices) < 60:
            raise InsufficientHistoryError(
                "At least 60 aligned daily prices are required for comparison."
            )
        # Normalize nullable pandas numeric dtypes before NumPy operations.
        returns = daily_returns(prices.astype(float, copy=False))
        if not np.isfinite(returns.to_numpy()).all():
            raise MarketDataUnavailableError(UNUSABLE)
        return history, returns

    if MARKET_BENCHMARK in tickers:
        return fetch(tickers)
    try:
        return fetch([*tickers, MARKET_BENCHMARK])
    except InvalidTickerError as exc:
        if set(exc.tickers) != {MARKET_BENCHMARK}:
            raise
    except (MarketDataUnavailableError, InsufficientHistoryError):
        # A failed batch can conceal which symbol failed. Retry just the
        # required holdings, so a missing optional index cannot block A/B.
        pass
    return fetch(tickers)


@dataclass
class _Side:
    metrics: dict[str, float | None]
    cumulative: pd.Series
    drawdown: pd.Series
    risk: dict[str, float | None]


def _evaluate(
    weights: dict[str, float],
    returns: pd.DataFrame,
    covariance: pd.DataFrame,
    benchmark: pd.Series | None,
    rate: float,
) -> _Side:
    vector = np.array([weights.get(symbol, 0.0) for symbol in returns.columns])
    daily = portfolio_returns(returns, vector)
    annual = annualized_geometric_return(daily)
    volatility = portfolio_volatility(covariance, vector)
    sharpe = sharpe_ratio(annual, volatility, rate)
    drawdown = drawdown_series(daily)
    beta = (
        market_factor_regression(daily, benchmark, rate).market_beta
        if benchmark is not None
        else None
    )
    shares = volatility_risk_contributions(covariance, vector)["risk_contribution"]
    return _Side(
        metrics={
            "annualized_return": annual,
            "annualized_volatility": volatility,
            "sharpe_ratio": sharpe,
            "var": historical_var(daily, CONFIDENCE),
            "cvar": historical_cvar(daily, CONFIDENCE),
            "max_drawdown": float(drawdown.min()),
            "market_beta": beta,
        },
        cumulative=wealth_index(daily) - 1,
        drawdown=drawdown,
        risk={
            ticker: None if volatility <= 1e-12 and ticker in weights else float(value)
            for ticker, value in shares.items()
        },
    )


def _scenarios(a: list[Position], b: list[Position]) -> list[ComparisonScenario]:
    scenarios = []
    for name, market, tech, bps in (
        ("2008-style Crisis", -0.35, -0.30, -150),
        ("COVID-style Crash", -0.30, -0.20, -100),
        ("Tech Selloff", -0.10, -0.25, 50),
        ("Rates +100 bps", 0.0, 0.0, 100),
    ):
        results = [
            run_stress_test(
                StressTestRequest(
                    positions=positions,
                    scenario_name=name,
                    market_shock=market or None,
                    tech_shock=tech or None,
                    rates_shock_bps=bps,
                )
            )
            for positions in (a, b)
        ]
        assumptions = {
            item.id: item
            for result in results
            for item in result.assumptions
            if item.source_type == "fallback_modeling_assumption"
        }
        scenarios.append(
            ComparisonScenario(
                name=name,
                market_shock=market,
                tech_shock=tech,
                rates_shock_bps=bps,
                impact=ComparedValue.between(
                    results[0].estimated_portfolio_return,
                    results[1].estimated_portfolio_return,
                ),
                assumptions=list(assumptions.values()),
            )
        )
    return scenarios


def compare_portfolios(
    request: CompareRequest, provider: MarketDataProvider
) -> CompareResponse:
    """Report B minus A with fixed daily weights and no trading costs."""
    # A zero-weight draft row should never shorten the sample for either side.
    a = [p for p in request.positions_a if p.weight > 0]
    b = [p for p in request.positions_b if p.weight > 0]
    wa = {p.ticker: p.weight for p in a}
    wb = {p.ticker: p.weight for p in b}
    tickers = list(wa | wb)
    history, returns = _common_history(provider, tickers, request.lookback_years)
    assets = returns[tickers]
    covariance = annualized_covariance(assets)
    spy = returns.get(MARKET_BENCHMARK)
    try:
        left = _evaluate(wa, assets, covariance, spy, request.risk_free_rate)
        right = _evaluate(wb, assets, covariance, spy, request.risk_free_rate)
        metrics = ComparisonMetrics(
            **{
                key: ComparedValue.between(value, right.metrics[key])
                for key, value in left.metrics.items()
            }
        )
        benchmark = wealth_index(spy) - 1 if spy is not None else [None] * len(returns)
        series = [
            ComparisonPoint(
                date=date.date().isoformat(),
                return_a=ra,
                return_b=rb,
                return_spy=rs,
                drawdown_a=da,
                drawdown_b=db,
            )
            for date, ra, rb, rs, da, db in zip(
                returns.index,
                left.cumulative,
                right.cumulative,
                benchmark,
                left.drawdown,
                right.drawdown,
                strict=True,
            )
        ]
        contributions = [
            ComparisonContribution(
                ticker=t,
                weight_a=wa.get(t, 0.0),
                weight_b=wb.get(t, 0.0),
                risk_a=left.risk[t],
                risk_b=right.risk[t],
            )
            for t in tickers
        ]
    except (ArithmeticError, ValidationError) as exc:
        raise MarketDataUnavailableError(UNUSABLE) from exc

    warnings = list(history.warnings)
    if history.prices.index[0] > history.prices.index[-1] - pd.DateOffset(
        years=request.lookback_years
    ) + pd.Timedelta(days=7):
        warnings.append("The common sample is shorter than the requested lookback.")
    if spy is None:
        warnings.append(
            "SPY history is unavailable. The benchmark and both betas are omitted."
        )
    elif metrics.market_beta.a is None:
        warnings.append("SPY returns have insufficient variance to estimate beta.")
    if metrics.sharpe_ratio.delta is None:
        warnings.append(
            "Zero volatility makes Sharpe and percentage risk contributions undefined for the affected portfolio."
        )
    return CompareResponse(
        data_quality=DataQuality(
            source=history.source,
            provenance=history.provenance,
            observations=len(series),
            start_date=series[0].date,
            end_date=series[-1].date,
            requested_lookback_years=request.lookback_years,
            warnings=warnings,
        ),
        risk_free_rate=request.risk_free_rate,
        confidence_level=CONFIDENCE,
        benchmark_available=spy is not None,
        metrics=metrics,
        series=series,
        contributions=contributions,
        scenarios=_scenarios(a, b),
    )

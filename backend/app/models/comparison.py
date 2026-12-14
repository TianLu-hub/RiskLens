"""Contracts for two portfolios measured on one common return sample."""

from __future__ import annotations

from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, field_validator

from app.models.portfolio import AnalyzeRequest, Position
from app.models.responses import DataQuality
from app.models.stress import StressAssumption


class CompareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    positions_a: list[Position] = Field(min_length=1, max_length=50)
    positions_b: list[Position] = Field(min_length=1, max_length=50)
    lookback_years: Literal[1, 3, 5] = 3
    risk_free_rate: float = Field(default=0.04, ge=-0.10, le=0.50)

    @field_validator("positions_a", "positions_b", mode="before")
    @classmethod
    def validate_allocation(cls, value: object) -> list[Position]:
        # Apply the existing long-only, unique ticker and unit-sum rules to
        # each side. Strict validation prevents True from becoming a 100% stake.
        return AnalyzeRequest.model_validate(
            {"positions": value}, strict=True
        ).positions

    @field_validator("lookback_years", mode="before")
    @classmethod
    def integer_years(cls, value: object) -> object:
        if type(value) is not int:  # True and 1.0 compare equal to Literal[1].
            raise ValueError("Lookback must be 1, 3 or 5 years")
        return value


class ComparedValue(BaseModel):
    a: FiniteFloat | None
    b: FiniteFloat | None
    delta: FiniteFloat | None = Field(description="B minus A, in the original units.")

    @classmethod
    def between(cls, a: float | None, b: float | None) -> Self:
        return cls(a=a, b=b, delta=None if a is None or b is None else b - a)


class ComparisonMetrics(BaseModel):
    annualized_return: ComparedValue
    annualized_volatility: ComparedValue
    sharpe_ratio: ComparedValue
    var: ComparedValue
    cvar: ComparedValue
    max_drawdown: ComparedValue
    market_beta: ComparedValue


class ComparisonPoint(BaseModel):
    """Returns are cumulative fractions, indexed by the same trading date."""

    date: str
    return_a: FiniteFloat
    return_b: FiniteFloat
    return_spy: FiniteFloat | None
    drawdown_a: FiniteFloat
    drawdown_b: FiniteFloat


class ComparisonContribution(BaseModel):
    ticker: str
    weight_a: FiniteFloat
    weight_b: FiniteFloat
    risk_a: FiniteFloat | None
    risk_b: FiniteFloat | None


class ComparisonScenario(BaseModel):
    name: str
    scenario_classification: Literal["hypothetical"] = "hypothetical"
    market_shock: float
    tech_shock: float
    rates_shock_bps: float
    impact: ComparedValue
    assumptions: list[StressAssumption]


class CompareResponse(BaseModel):
    data_quality: DataQuality
    risk_free_rate: float
    confidence_level: float
    benchmark_available: bool
    metrics: ComparisonMetrics
    series: list[ComparisonPoint]
    contributions: list[ComparisonContribution]
    scenarios: list[ComparisonScenario]

"""Replaceable market-data access with validation, alignment, and TTL caching."""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections import OrderedDict
from collections.abc import Iterator
from concurrent.futures import Future
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from threading import Lock

import numpy as np
import pandas as pd
import yfinance as yf
from pandas.api.types import is_bool_dtype, is_complex_dtype, is_numeric_dtype
from yfinance.exceptions import YFPricesMissingError

from app.data.provenance import AssetCoverage, MarketDataProvenance

_CacheKey = tuple[str, str, str]
_BatchKey = tuple[tuple[str, ...], str, str]
_YAHOO_LOCK = Lock()
_YAHOO_WAIT_SECONDS = 10
_SHARED_FETCH_WAIT_SECONDS = 30
_UNAVAILABLE = "Market data is temporarily unavailable. Please try again."


class MarketDataError(RuntimeError):
    """Base class for user-safe market-data failures."""


class InvalidTickerError(MarketDataError):
    """Raised when one or more tickers have no usable history."""

    def __init__(self, tickers: list[str]) -> None:
        self.tickers = tickers
        super().__init__(f"No usable price history for: {', '.join(tickers)}")


class MarketDataUnavailableError(MarketDataError):
    """Raised when the upstream provider cannot be reached."""


class InsufficientHistoryError(MarketDataError):
    """Raised when aligned data cannot support reliable analytics."""


@contextmanager
def _yahoo_request() -> Iterator[None]:
    """Protect yfinance 0.2.65's process-wide results across provider instances.

    download() resets the results map. Even a failed Ticker.history() writes
    to it. Allow parallel tickers within a batch, but never overlapping calls.
    """
    if not _YAHOO_LOCK.acquire(timeout=_YAHOO_WAIT_SECONDS):
        raise MarketDataUnavailableError(_UNAVAILABLE)
    try:
        yield
    finally:
        _YAHOO_LOCK.release()


@dataclass(frozen=True)
class PriceHistory:
    """Normalized adjusted closing prices plus data-quality notes."""

    prices: pd.DataFrame
    source: str
    warnings: list[str]
    provenance: MarketDataProvenance | None = None


@dataclass(frozen=True)
class _RawHistory:
    """One security's observations before any portfolio-specific alignment."""

    prices: pd.Series
    fetched_at: datetime
    adjusted: bool


class MarketDataProvider(ABC):
    """Interface implemented by all future price-history providers."""

    @abstractmethod
    def get_adjusted_prices(
        self, tickers: list[str], start: datetime, end: datetime
    ) -> PriceHistory:
        """Return aligned adjusted closing prices for all requested tickers."""


class YahooFinanceProvider(MarketDataProvider):
    """Yahoo Finance implementation isolated behind the provider interface."""

    def __init__(
        self,
        cache_ttl: timedelta = timedelta(minutes=15),
        *,
        max_cache_entries: int = 128,
    ) -> None:
        if max_cache_entries < 1:
            raise ValueError("max_cache_entries must be positive")
        self.cache_ttl = cache_ttl
        self.max_cache_entries = max_cache_entries
        self._cache: OrderedDict[_CacheKey, _RawHistory] = OrderedDict()
        self._pending: dict[_BatchKey, Future[PriceHistory]] = {}
        self._lock = Lock()

    def get_adjusted_prices(
        self, tickers: list[str], start: datetime, end: datetime
    ) -> PriceHistory:
        normalized = sorted({ticker.strip().upper() for ticker in tickers})
        dates = (start.date().isoformat(), end.date().isoformat())
        key = (tuple(normalized), *dates)
        with self._lock:
            owner = key not in self._pending
            if owner:
                self._pending[key] = Future()
            pending = self._pending[key]

        # Equivalent requests share one fetch, including recovery and validation.
        # Wait outside the cache lock so unrelated cache hits stay responsive.
        if owner:
            try:
                history = self._fetch_history(normalized, dates, start, end)
                pending.set_result(history)
            except BaseException as exc:
                pending.set_exception(exc)
                raise
            finally:
                with self._lock:
                    del self._pending[key]
        else:
            try:
                history = pending.result(timeout=_SHARED_FETCH_WAIT_SECONDS)
            except TimeoutError as exc:
                raise MarketDataUnavailableError(_UNAVAILABLE) from exc

        # Callers may freely modify their own copy of a shared result.
        with self._lock:
            return PriceHistory(
                prices=history.prices.copy(deep=True),
                source=history.source,
                warnings=list(history.warnings),
                provenance=history.provenance.model_copy(deep=True)
                if history.provenance is not None
                else None,
            )

    def _fetch_history(
        self,
        normalized: list[str],
        dates: tuple[str, str],
        start: datetime,
        end: datetime,
    ) -> PriceHistory:
        with self._lock:
            self._evict_expired(datetime.now(UTC))
            cached = {}
            for ticker in normalized:
                key = (ticker, *dates)
                if key in self._cache:
                    self._cache.move_to_end(key)
                    cached[ticker] = self._cache[key]

        if len({item.adjusted for item in cached.values()}) > 1:
            cached = {}
        missing = [ticker for ticker in normalized if ticker not in cached]
        fresh = self._fetch_raw(missing, start, end) if missing else {}
        histories = cached | fresh
        # Refresh once if the new batch has a different basis or a cached
        # observation expired while the upstream request was in progress.
        if (
            cached
            and fresh
            and (
                len({item.adjusted for item in histories.values()}) > 1
                or datetime.now(UTC) - min(item.fetched_at for item in cached.values())
                >= self.cache_ttl
            )
        ):
            cached = {}
            fresh = histories = self._fetch_raw(normalized, start, end)

        # The same pandas Series may be used by overlapping portfolio requests.
        with self._lock:
            original_prices = pd.concat(
                [histories[ticker].prices for ticker in normalized], axis=1
            ).sort_index()
        result = self._align_history(
            original_prices,
            fetched_at=min(item.fetched_at for item in histories.values()),
            has_adjusted_close=histories[normalized[0]].adjusted,
            cached_tickers=list(cached),
            fetched_tickers=list(fresh),
        )
        # Publish only after validation and alignment succeed. A delayed
        # overlapping request must not overwrite a newer observation.
        if fresh:
            with self._lock:
                now = datetime.now(UTC)
                self._evict_expired(now)
                for ticker, item in fresh.items():
                    key = (ticker, *dates)
                    previous = self._cache.get(key)
                    if now - item.fetched_at >= self.cache_ttl or (
                        previous and previous.fetched_at > item.fetched_at
                    ):
                        continue
                    self._cache[key] = item
                    self._cache.move_to_end(key)
                while len(self._cache) > self.max_cache_entries:
                    self._cache.popitem(last=False)
        return result

    def _fetch_raw(
        self, tickers: list[str], start: datetime, end: datetime
    ) -> dict[str, _RawHistory]:
        prices, adjusted = self._download_prices(tickers, start, end)
        fetched_at = datetime.now(UTC)
        if not prices.columns.is_unique:
            raise MarketDataUnavailableError(_UNAVAILABLE)
        prices = prices[tickers]
        self._validate_observed_prices(prices)
        prices.index = self._validated_trading_dates(prices.index)
        # Yahoo outer-joins ticker calendars. Do not carry another security's
        # dates into a later subset. Preserve explicitly empty provider rows,
        # including single-ticker gaps, for the existing fill/coverage policy.
        empty_rows = prices.isna().all(axis=1)
        return {
            ticker: _RawHistory(
                values[values.notna() | empty_rows].copy(), fetched_at, adjusted
            )
            for ticker, values in prices.items()
        }

    def _align_history(
        self,
        original_prices: pd.DataFrame,
        *,
        fetched_at: datetime,
        has_adjusted_close: bool,
        cached_tickers: list[str],
        fetched_tickers: list[str],
    ) -> PriceHistory:
        original_counts = original_prices.notna().sum()

        # Short exchange-specific gaps are forward-filled. Remaining rows are
        # restricted to the common date range so portfolio returns are aligned.
        prices = original_prices.ffill(limit=3).dropna(how="any")
        if len(prices) < 60:
            raise InsufficientHistoryError(
                "Fewer than 60 aligned trading days are available for this portfolio."
            )

        warnings: list[str] = []
        if not has_adjusted_close:
            warnings.append(
                "Yahoo Finance did not provide adjusted closes; unadjusted Close was used. "
                "Dividend and split treatment may differ."
            )
        for ticker, count in original_counts.items():
            if count < 252:
                warnings.append(
                    f"{ticker} has only {int(count)} observations; estimates may be less stable."
                )
        if len(prices) < int(original_counts.max()):
            warnings.append(
                "Assets had mismatched histories; analytics use their common aligned date range."
            )

        coverage = [
            AssetCoverage(
                ticker=ticker,
                observed_prices=int(original_counts[ticker]),
                missing_prices=int(original_prices[ticker].isna().sum()),
                filled_prices=int(
                    original_prices.loc[prices.index, ticker].isna().sum()
                ),
                first_observed_date=original_prices[ticker]
                .first_valid_index()
                .date()
                .isoformat(),
                last_observed_date=original_prices[ticker]
                .last_valid_index()
                .date()
                .isoformat(),
            )
            for ticker in original_prices.columns
        ]

        return PriceHistory(
            prices=prices.astype(float),
            source="Yahoo Finance",
            warnings=warnings,
            provenance=MarketDataProvenance(
                data_type="historical",
                fetched_at=fetched_at,
                cache_hit=not fetched_tickers,
                cached_tickers=cached_tickers,
                fetched_tickers=fetched_tickers,
                cache_ttl_seconds=max(0, int(self.cache_ttl.total_seconds())),
                price_basis="adjusted_close"
                if has_adjusted_close
                else "unadjusted_close",
                price_start_date=prices.index[0].date().isoformat(),
                price_end_date=prices.index[-1].date().isoformat(),
                raw_price_rows=len(original_prices),
                aligned_price_rows=len(prices),
                dropped_price_rows=len(original_prices) - len(prices),
                forward_fill_limit=3,
                assets=coverage,
            ),
        )

    def _download_prices(
        self, tickers: list[str], start: datetime, end: datetime
    ) -> tuple[pd.DataFrame, bool]:
        """Recover incomplete batch downloads without guessing ticker validity.

        yfinance.download catches ticker-level exceptions and returns empty/NaN
        columns even for timeouts and rate limits. Retry only missing symbols
        through history(raise_errors=True), which preserves the failure cause.
        Successful batches retain the existing price selection and alignment.
        """

        date_range = {
            "start": start.date().isoformat(),
            "end": end.date().isoformat(),
        }
        with _yahoo_request():
            try:
                raw = yf.download(
                    tickers,
                    **date_range,
                    auto_adjust=False,
                    progress=False,
                    threads=True,
                    group_by="column",
                    timeout=10,
                )
            except Exception as exc:  # yfinance exposes several transport exceptions
                raise MarketDataUnavailableError(_UNAVAILABLE) from exc

        if raw is None or raw.empty:
            prices = pd.DataFrame()
            adjusted: bool | None = None
        else:
            prices = self._extract_adjusted_close(raw, tickers)
            adjusted = self._has_adjusted_close(raw)
        missing = [
            ticker
            for ticker in tickers
            if ticker not in prices.columns or prices[ticker].dropna().empty
        ]
        if not missing:
            return prices, bool(adjusted)
        # Bound extra upstream work, including a wholly unavailable large batch.
        # A failure never creates a cache entry or a synthetic replacement.
        if len(missing) > 5:
            raise MarketDataUnavailableError(
                "Market data returned too many incomplete histories. Please try again."
            )
        remaining = prices.drop(columns=missing, errors="ignore")
        recovered = []
        if len(remaining.columns):
            remaining.index = self._validated_trading_dates(remaining.index)
            recovered.append(remaining)
        else:
            adjusted = None

        for ticker in missing:
            try:
                with _yahoo_request():
                    raw_retry = yf.Ticker(ticker).history(
                        **date_range,
                        period=None,
                        auto_adjust=False,
                        actions=False,
                        timeout=10,
                        raise_errors=True,
                    )
            except YFPricesMissingError as exc:
                # This exception also wraps malformed responses/HTTP failures.
                # Only Yahoo's explicit no-data response supports a no-history
                # result. Missing timezone metadata alone is ambiguous too.
                detail = exc.debug_info.lower()
                if 'yahoo error = "' in detail and (
                    "no data found" in detail or "symbol not found" in detail
                ):
                    raise InvalidTickerError([ticker]) from exc
                raise MarketDataUnavailableError(
                    f"Market data could not confirm price history for {ticker}. "
                    "Please try again."
                ) from exc
            except Exception as exc:
                raise MarketDataUnavailableError(
                    f"Market data is temporarily unavailable for {ticker}. "
                    "Please try again."
                ) from exc

            if raw_retry is None or raw_retry.empty:
                raise MarketDataUnavailableError(
                    f"Market data returned an empty response for {ticker}. "
                    "Please try again."
                )
            retry_prices = self._extract_adjusted_close(raw_retry, [ticker])
            if ticker not in retry_prices or retry_prices[ticker].dropna().empty:
                raise MarketDataUnavailableError(
                    f"Market data returned an incomplete history for {ticker}. "
                    "Please try again."
                )
            retry_adjusted = self._has_adjusted_close(raw_retry)
            if adjusted is not None and adjusted != retry_adjusted:
                raise MarketDataUnavailableError(
                    "Market data returned inconsistent adjusted closing prices. "
                    "Please try again."
                )
            adjusted = retry_adjusted
            retry_prices.index = self._validated_trading_dates(retry_prices.index)
            recovered.append(retry_prices)
        return pd.concat(recovered, axis=1), bool(adjusted)

    @staticmethod
    def _has_adjusted_close(raw: pd.DataFrame) -> bool:
        fields = (
            raw.columns.get_level_values(0)
            if isinstance(raw.columns, pd.MultiIndex)
            else raw.columns
        )
        return "Adj Close" in fields

    def _evict_expired(self, now: datetime) -> None:
        """Release expired snapshots on access; caller must hold self._lock.

        LRU order is not timestamp order: a hit changes recency, not fetch time.
        Scan the bounded cache so a recently used but expired entry is removed too.
        """

        expired = [
            key
            for key, item in self._cache.items()
            if now - item.fetched_at >= self.cache_ttl
        ]
        for key in expired:
            del self._cache[key]

    @staticmethod
    def _validated_trading_dates(index: pd.Index) -> pd.DatetimeIndex:
        """Require one observation per local trading date for daily history.

        Do not infer dates from integers/strings, drop duplicates, or shift
        exchange dates via UTC conversion. Reject malformed samples before
        sorting, filling, counting observations, or caching.
        """

        message = (
            "Market data contains invalid trading dates: expected valid, unique "
            "daily timestamps. Please try again."
        )
        if not isinstance(index, pd.DatetimeIndex) or index.hasnans:
            raise MarketDataUnavailableError(message)
        local_dates = index.tz_localize(None)
        if not local_dates.is_normalized:
            local_dates = local_dates.normalize()
        if not local_dates.is_unique:
            raise MarketDataUnavailableError(message)
        return local_dates

    @staticmethod
    def _validate_observed_prices(prices: pd.DataFrame) -> None:
        """Reject corrupt observations before alignment, filling, or caching.

        Missing values retain the existing gap-handling policy. Invalid observed
        prices are never silently converted to missing data or forward-filled.
        """

        message = (
            "Market data contains invalid closing prices: observed prices must be "
            "finite, numeric, and strictly positive. Please try again."
        )
        if any(
            not is_numeric_dtype(dtype)
            or is_bool_dtype(dtype)
            or is_complex_dtype(dtype)
            for dtype in prices.dtypes
        ):
            raise MarketDataUnavailableError(message)
        values = prices.to_numpy(dtype=float, na_value=np.nan)
        observed = values[~np.isnan(values)]
        if not np.isfinite(observed).all() or (observed <= 0).any():
            raise MarketDataUnavailableError(message)

    @staticmethod
    def _extract_adjusted_close(raw: pd.DataFrame, tickers: list[str]) -> pd.DataFrame:
        fields = (
            raw.columns.get_level_values(0)
            if isinstance(raw.columns, pd.MultiIndex)
            else raw.columns
        )
        if "Adj Close" not in fields and "Close" not in fields:
            # A populated but incomplete provider response is not evidence that
            # the requested ticker is invalid. Do not cache it or invent prices.
            raise MarketDataUnavailableError(
                "Market data did not include closing prices. Please try again."
            )
        field = "Adj Close" if "Adj Close" in fields else "Close"
        if isinstance(raw.columns, pd.MultiIndex):
            extracted = raw[field]
            if isinstance(extracted, pd.Series):
                return extracted.to_frame(name=tickers[0])
            return extracted.rename(columns=str.upper)

        return raw[field].to_frame(name=tickers[0])


_provider: MarketDataProvider = YahooFinanceProvider()


def get_market_data_provider() -> MarketDataProvider:
    """FastAPI dependency hook, replaceable in tests and future deployments."""

    return _provider

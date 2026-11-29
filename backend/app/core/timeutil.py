"""Timezone helpers. Storage is UTC; business rules run in the facility's local time."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from functools import lru_cache
from zoneinfo import ZoneInfo

from app.core.errors import RuleViolation

MINUTES_PER_DAY = 1440


@lru_cache(maxsize=64)
def zone(name: str) -> ZoneInfo:
    return ZoneInfo(name)


def require_aware(dt: datetime, field: str = "datetime") -> datetime:
    if dt.tzinfo is None or dt.utcoffset() is None:
        raise RuleViolation(f"{field} must include a timezone offset.", code="validation_error")
    return dt


def to_utc(dt: datetime) -> datetime:
    return require_aware(dt).astimezone(UTC)


def local_at(day: date, minute_of_day: int, tz: ZoneInfo) -> datetime:
    """Wall-clock local datetime for ``day`` + minutes (0..1440; 1440 = next midnight)."""
    if not 0 <= minute_of_day <= MINUTES_PER_DAY:
        raise ValueError("minute_of_day out of range")
    if minute_of_day == MINUTES_PER_DAY:
        return datetime.combine(day + timedelta(days=1), time(0), tzinfo=tz)
    return datetime.combine(day, time(minute_of_day // 60, minute_of_day % 60), tzinfo=tz)


def local_day_bounds_utc(day: date, tz: ZoneInfo) -> tuple[datetime, datetime]:
    return local_at(day, 0, tz).astimezone(UTC), local_at(day, MINUTES_PER_DAY, tz).astimezone(UTC)


def minute_of_day(local_dt: datetime) -> int:
    return local_dt.hour * 60 + local_dt.minute


def floor_to_grid(local_dt: datetime, granularity_minutes: int) -> datetime:
    m = minute_of_day(local_dt)
    return local_at(local_dt.date(), m - m % granularity_minutes, local_dt.tzinfo)  # type: ignore[arg-type]


def iso_weekday0(day: date) -> int:
    """Monday = 0 … Sunday = 6 (matches court_operating_hours.day_of_week)."""
    return day.weekday()

"""Single source of "now" for business logic.

All rules (holds, cutoffs, check-in windows, OTP expiry, token expiry) read time from here so tests
can freeze and advance it deterministically. Always returns an aware UTC datetime.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

_frozen: datetime | None = None


def now() -> datetime:
    return _frozen if _frozen is not None else datetime.now(UTC)


def freeze(at: datetime) -> datetime:
    global _frozen
    if at.tzinfo is None:
        raise ValueError("clock.freeze() requires an aware datetime")
    _frozen = at.astimezone(UTC)
    return _frozen


def advance(**delta: float) -> datetime:
    if _frozen is None:
        raise RuntimeError("clock.advance() requires a frozen clock")
    return freeze(_frozen + timedelta(**delta))


def unfreeze() -> None:
    global _frozen
    _frozen = None

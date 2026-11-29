"""Price quoting — pure functions over pricing rules (no DB access), so they are trivially testable.

A booking is split into 15-minute segments; each segment is priced by the best matching rule:
highest ``priority`` → court-specific over facility-wide → higher rate (deterministic tie-break).
Total = Σ(rate_per_hour × minutes) / 60, rounded half-up once at the end (exact for whole-rupee rates).
A segment with no matching rule makes the slot unpriceable (→ not bookable).
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from app.core.money import _div_round_half_up
from app.core.timeutil import MINUTES_PER_DAY, minute_of_day

SEGMENT_MINUTES = 15


class RuleLike(Protocol):
    court_id: uuid.UUID | None
    name: str
    days_of_week: list[int]
    start_minute: int
    end_minute: int
    rate_per_hour_paise: int
    priority: int
    valid_from: object
    valid_to: object
    is_active: bool


@dataclass(frozen=True)
class PriceQuote:
    total_paise: int
    labels: tuple[str, ...]


def quote_price(
    rules: Sequence[RuleLike], *, court_id: uuid.UUID, start_local: datetime, end_local: datetime
) -> PriceQuote | None:
    day = start_local.date()
    dow = day.weekday()
    start_m = minute_of_day(start_local)
    end_m = start_m + int((end_local - start_local).total_seconds() // 60)
    if end_m > MINUTES_PER_DAY or end_m <= start_m:
        return None
    candidates = [
        r
        for r in rules
        if r.is_active
        and (r.court_id is None or r.court_id == court_id)
        and dow in r.days_of_week
        and (r.valid_from is None or r.valid_from <= day)  # type: ignore[operator]
        and (r.valid_to is None or day <= r.valid_to)  # type: ignore[operator]
    ]
    numerator = 0
    labels: list[str] = []
    m = start_m
    while m < end_m:
        seg_end = min(m - m % SEGMENT_MINUTES + SEGMENT_MINUTES, end_m)
        covering = [r for r in candidates if r.start_minute <= m and seg_end <= r.end_minute]
        if not covering:
            return None
        best = max(covering, key=lambda r: (r.priority, r.court_id is not None, r.rate_per_hour_paise))
        numerator += best.rate_per_hour_paise * (seg_end - m)
        if best.name not in labels:
            labels.append(best.name)
        m = seg_end
    return PriceQuote(total_paise=_div_round_half_up(numerator, 60), labels=tuple(labels))

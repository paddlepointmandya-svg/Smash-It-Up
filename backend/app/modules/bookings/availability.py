"""Availability — the same engine for online, QR and reception (only the audience rules differ)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.errors import RuleViolation
from app.core.timeutil import floor_to_grid, local_at, local_day_bounds_utc, zone
from app.models.base import BLOCKING_BOOKING_STATUSES
from app.modules.bookings.models import Booking
from app.modules.bookings.service import Audience
from app.modules.facilities import service as facilities
from app.modules.facilities.models import Court, CourtBlock, Facility
from app.modules.facilities.policy import BookingPolicy, get_booking_policy
from app.modules.facilities.pricing import quote_price


@dataclass
class Slot:
    start_at: datetime
    end_at: datetime
    available: bool
    reason: str | None
    price_paise: int | None
    labels: tuple[str, ...]


@dataclass
class Occupancy:
    start_at: datetime
    end_at: datetime
    kind: str  # booking | hold | block
    booking_id: uuid.UUID | None = None
    status: str | None = None


@dataclass
class CourtDay:
    court: Court
    open_windows: list[tuple[datetime, datetime]]
    slots: list[Slot] = field(default_factory=list)
    occupancy: list[Occupancy] = field(default_factory=list)


def _overlaps(a_start: datetime, a_end: datetime, b_start: datetime, b_end: datetime) -> bool:
    return a_start < b_end and b_start < a_end


def day_availability(
    db: Session,
    facility: Facility,
    day: date,
    duration_minutes: int,
    *,
    audience: Audience,
    court_ids: list[uuid.UUID] | None = None,
) -> tuple[BookingPolicy, list[CourtDay]]:
    policy = get_booking_policy(db, facility.id)
    if duration_minutes not in policy.allowed_durations:
        raise RuleViolation(
            "That duration is not offered.", code="invalid_duration", details={"allowed": policy.allowed_durations}
        )
    tz = zone(facility.timezone)
    now = clock.now()
    now_local = now.astimezone(tz)
    gran = policy.slot_granularity_minutes

    courts = [c for c in facilities.list_courts(db, facility.id) if audience == "staff" or c.online_booking_enabled]
    if court_ids:
        courts = [c for c in courts if c.id in set(court_ids)]
    ids = [c.id for c in courts]
    day_start, day_end = local_day_bounds_utc(day, tz)
    windows = facilities.operating_windows(db, ids, day)
    bookings = (
        db.execute(
            select(
                Booking.id, Booking.court_id, Booking.start_at, Booking.end_at, Booking.status, Booking.hold_expires_at
            ).where(
                Booking.court_id.in_(ids),
                Booking.status.in_(BLOCKING_BOOKING_STATUSES),
                Booking.start_at < day_end,
                Booking.end_at > day_start,
            )
        ).all()
        if ids
        else []
    )
    live = [b for b in bookings if not (b.status == "held" and b.hold_expires_at and b.hold_expires_at <= now)]
    blocks = (
        db.execute(
            select(CourtBlock.court_id, CourtBlock.start_at, CourtBlock.end_at).where(
                CourtBlock.court_id.in_(ids),
                CourtBlock.cancelled_at.is_(None),
                CourtBlock.start_at < day_end,
                CourtBlock.end_at > day_start,
            )
        ).all()
        if ids
        else []
    )
    rules = facilities.load_active_rules(db, facility.id)
    too_far = (day - now_local.date()).days > policy.max_advance_days
    earliest = (
        now + timedelta(minutes=policy.min_lead_minutes)
        if audience == "customer"
        else floor_to_grid(now_local, gran).astimezone(UTC)
    )

    result: list[CourtDay] = []
    for court in courts:
        court_windows = windows.get(court.id, [])
        court_bookings = [b for b in live if b.court_id == court.id]
        court_blocks = [b for b in blocks if b.court_id == court.id]
        cd = CourtDay(
            court=court, open_windows=[(local_at(day, o, tz), local_at(day, c, tz)) for o, c in court_windows]
        )
        for open_m, close_m in court_windows:
            m = open_m + (-open_m % gran)
            while m + duration_minutes <= close_m:
                s_local, e_local = local_at(day, m, tz), local_at(day, m + duration_minutes, tz)
                s, e = s_local.astimezone(UTC), e_local.astimezone(UTC)
                reason: str | None = None
                if too_far:
                    reason = "too_far"
                elif s < earliest or e <= now:
                    reason = "past"
                elif not court.is_active:
                    reason = "court_unavailable"
                elif any(_overlaps(s, e, b.start_at, b.end_at) for b in court_blocks):
                    reason = "blocked"
                else:
                    hit = next((b for b in court_bookings if _overlaps(s, e, b.start_at, b.end_at)), None)
                    if hit is not None:
                        reason = "held" if hit.status == "held" else "booked"
                quote = quote_price(rules, court_id=court.id, start_local=s_local, end_local=e_local)
                if quote is None and reason is None:
                    reason = "no_price"
                cd.slots.append(
                    Slot(
                        s,
                        e,
                        reason is None,
                        reason,
                        quote.total_paise if quote else None,
                        quote.labels if quote else (),
                    )
                )
                m += gran
        cd.occupancy = sorted(
            [
                Occupancy(b.start_at, b.end_at, "hold" if b.status == "held" else "booking", b.id, b.status)
                for b in court_bookings
            ]
            + [Occupancy(b.start_at, b.end_at, "block") for b in court_blocks],
            key=lambda o: o.start_at,
        )
        result.append(cd)
    return policy, result

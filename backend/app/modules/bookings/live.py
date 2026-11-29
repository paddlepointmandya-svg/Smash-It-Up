"""Live court board (reception) and public court status (no personal data)."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.timeutil import local_at, local_day_bounds_utc, minute_of_day, zone
from app.modules.bookings.models import Booking
from app.modules.customers.models import Customer
from app.modules.facilities import service as facilities
from app.modules.facilities.models import Court, CourtBlock, Facility

ACTIVE_STATUSES = ("held", "confirmed", "checked_in")


@dataclass
class BoardEntry:
    booking: Booking
    customer_name: str | None


@dataclass
class CourtBoard:
    court: Court
    state: str  # available | booked | in_play | held | maintenance | closed
    until: datetime | None
    next_free_at: datetime | None
    current: BoardEntry | None
    upcoming: list[BoardEntry] = field(default_factory=list)
    today: list[BoardEntry] = field(default_factory=list)


def live_board(db: Session, facility: Facility, now: datetime | None = None) -> list[CourtBoard]:
    now = now or clock.now()
    tz = zone(facility.timezone)
    now_local = now.astimezone(tz)
    day = now_local.date()
    day_start, day_end = local_day_bounds_utc(day, tz)
    courts = facilities.list_courts(db, facility.id)
    ids = [c.id for c in courts]
    windows = facilities.operating_windows(db, ids, day)
    rows = (
        db.execute(
            select(Booking, Customer.full_name)
            .outerjoin(Customer, Customer.id == Booking.customer_id)
            .where(
                Booking.court_id.in_(ids),
                Booking.start_at < day_end,
                Booking.end_at > day_start,
                Booking.status.notin_(("expired",)),
            )
            .order_by(Booking.start_at)
        ).all()
        if ids
        else []
    )
    blocks = (
        db.scalars(
            select(CourtBlock).where(
                CourtBlock.court_id.in_(ids),
                CourtBlock.cancelled_at.is_(None),
                CourtBlock.start_at < day_end,
                CourtBlock.end_at > day_start,
            )
        ).all()
        if ids
        else []
    )

    def active(b: Booking) -> bool:
        expired_hold = b.status == "held" and b.hold_expires_at is not None and b.hold_expires_at <= now
        return b.status in ACTIVE_STATUSES and not expired_hold

    boards: list[CourtBoard] = []
    for court in courts:
        entries = [BoardEntry(b, name or b.guest_name) for b, name in rows if b.court_id == court.id]
        current = next((e for e in entries if active(e.booking) and e.booking.start_at <= now < e.booking.end_at), None)
        block = next((b for b in blocks if b.court_id == court.id and b.start_at <= now < b.end_at), None)
        m = minute_of_day(now_local)
        open_window = next(((o, c) for o, c in windows.get(court.id, []) if o <= m < c), None)
        upcoming = [e for e in entries if active(e.booking) and e.booking.start_at > now]
        if block is not None:
            state, until = "maintenance", block.end_at
        elif current is not None:
            state = {"checked_in": "in_play", "confirmed": "booked", "held": "held"}[current.booking.status]
            until = current.booking.end_at
        elif open_window is None:
            state, until = "closed", None
        else:
            state = "available"
            until = upcoming[0].booking.start_at if upcoming else local_at(day, open_window[1], tz)
        next_free = None if state == "available" else _next_free(now, entries, blocks, court.id, until)
        boards.append(
            CourtBoard(
                court=court,
                state=state,
                until=until,
                next_free_at=next_free,
                current=current,
                upcoming=upcoming[:5],
                today=entries,
            )
        )
    return boards


def _next_free(now: datetime, entries: list[BoardEntry], blocks: list[CourtBlock], court_id, start) -> datetime | None:
    if start is None:
        return None
    t = start
    for _ in range(50):  # walk back-to-back occupancy
        nxt = next(
            (
                e.booking.end_at
                for e in entries
                if e.booking.status in ACTIVE_STATUSES and e.booking.start_at <= t < e.booking.end_at
            ),
            None,
        )
        nxt = nxt or next((b.end_at for b in blocks if b.court_id == court_id and b.start_at <= t < b.end_at), None)
        if nxt is None:
            return t
        t = nxt
    return t


PUBLIC_STATE = {
    "available": "available",
    "booked": "in_use",
    "in_play": "in_use",
    "held": "in_use",
    "maintenance": "maintenance",
    "closed": "closed",
}

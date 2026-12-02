"""Booking requests. Functions flush; entrypoints commit. A request never holds a court."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.context import current
from app.core.errors import AppError, Conflict, NotFound, RateLimited, RuleViolation
from app.core.ids import booking_reference
from app.modules.audit.service import Actor
from app.modules.audit.service import record as audit
from app.modules.booking_requests.models import OPEN_REQUEST_STATUSES, BookingRequest
from app.modules.bookings import workflows
from app.modules.bookings.availability import day_availability
from app.modules.customers.service import get_or_create_by_phone, normalize_phone
from app.modules.facilities import service as facilities
from app.modules.facilities.models import Court, Facility
from app.modules.identity.service import Principal

MAX_OPEN_PER_PHONE = 3
MAX_PER_IP_HOUR = 10
MAX_PER_PHONE_DAY = 6


def _new_reference(db: Session) -> str:
    for _ in range(5):
        ref = booking_reference("REQ")
        if db.scalar(select(BookingRequest.id).where(BookingRequest.reference == ref)) is None:
            return ref
    raise Conflict("Please try again.", code="try_again")


def create_request(
    db: Session,
    facility: Facility,
    *,
    name: str,
    phone: str,
    start_at: datetime,
    duration_minutes: int,
    court_id: uuid.UUID | None,
    note: str | None,
    source: str = "online",
) -> BookingRequest:
    name = name.strip()
    if len(name) < 2:
        raise RuleViolation("Enter your name.", code="validation_error")
    phone_e164 = normalize_phone(phone)
    now = clock.now()
    ctx = current()
    ip = ctx.ip if ctx else None
    # Serialise per phone so parallel taps can't slip past the limits.
    db.execute(select(func.pg_advisory_xact_lock(func.hashtext("booking_request:" + phone_e164))))
    open_n = db.scalar(
        select(func.count())
        .select_from(BookingRequest)
        .where(BookingRequest.phone_e164 == phone_e164, BookingRequest.status.in_(OPEN_REQUEST_STATUSES))
    )
    day_n = db.scalar(
        select(func.count())
        .select_from(BookingRequest)
        .where(BookingRequest.phone_e164 == phone_e164, BookingRequest.created_at > now - timedelta(days=1))
    )
    if (open_n or 0) >= MAX_OPEN_PER_PHONE or (day_n or 0) >= MAX_PER_PHONE_DAY:
        raise RateLimited(
            "You already have requests waiting. We'll call you soon, or call us directly.",
            code="too_many_requests",
            retry_after=3600,
        )
    if ip:
        ip_n = db.scalar(
            select(func.count())
            .select_from(BookingRequest)
            .where(BookingRequest.ip == ip, BookingRequest.created_at > now - timedelta(hours=1))
        )
        if (ip_n or 0) >= MAX_PER_IP_HOUR:
            raise RateLimited("Too many requests from this network.", code="too_many_requests", retry_after=3600)

    # The slot must be genuinely free right now (same engine as the booking page) — otherwise say so.
    tz_day = start_at.astimezone(_tz(facility)).date()
    _, days = day_availability(
        db, facility, tz_day, duration_minutes, audience="customer", court_ids=[court_id] if court_id else None
    )
    match = [(cd.court, s) for cd in days for s in cd.slots if s.start_at == start_at and s.available]
    if not match:
        raise Conflict("That time is no longer free. Please pick another.", code="slot_unavailable")
    price = min((s.price_paise for _, s in match if s.price_paise is not None), default=None)
    customer, _ = get_or_create_by_phone(db, phone_e164, full_name=name, source="online")
    req = BookingRequest(
        id=uuid.uuid4(),
        facility_id=facility.id,
        reference=_new_reference(db),
        customer_id=customer.id,
        name=name[:120],
        phone_e164=phone_e164,
        court_id=court_id,
        start_at=start_at,
        end_at=start_at + timedelta(minutes=duration_minutes),
        duration_minutes=duration_minutes,
        quoted_price_paise=price,
        note=(note or "").strip()[:500] or None,
        source=source,
        status="new",
        ip=ip,
    )
    db.add(req)
    db.flush()
    audit(
        db,
        action="booking_request.created",
        entity_type="booking_request",
        entity_id=req.id,
        actor=Actor("customer", customer.id),
        facility_id=facility.id,
        details={"reference": req.reference, "start_at": start_at.isoformat(), "duration": duration_minutes},
    )
    return req


def _tz(facility: Facility):
    from app.core.timeutil import zone

    return zone(facility.timezone)


def list_requests(
    db: Session, facility_id: uuid.UUID, *, status: str | None = None, limit: int = 100
) -> list[BookingRequest]:
    q = select(BookingRequest).where(BookingRequest.facility_id == facility_id)
    if status == "open":
        q = q.where(BookingRequest.status.in_(OPEN_REQUEST_STATUSES))
    elif status:
        q = q.where(BookingRequest.status == status)
    return list(db.scalars(q.order_by(BookingRequest.start_at).limit(limit)))


def count_new(db: Session, facility_id: uuid.UUID) -> int:
    return int(
        db.scalar(
            select(func.count())
            .select_from(BookingRequest)
            .where(BookingRequest.facility_id == facility_id, BookingRequest.status == "new")
        )
        or 0
    )


def _lock(db: Session, facility_id: uuid.UUID, request_id: uuid.UUID) -> BookingRequest:
    req = db.scalar(
        select(BookingRequest)
        .where(BookingRequest.id == request_id, BookingRequest.facility_id == facility_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if req is None:
        raise NotFound("Request not found.", code="request_not_found")
    return req


def mark(
    db: Session, facility: Facility, request_id: uuid.UUID, status: str, actor: Actor, *, staff_note: str | None
) -> BookingRequest:
    """Staff: contacted / declined (booking goes through ``book``)."""
    if status not in ("contacted", "declined"):
        raise RuleViolation("Unknown status.", code="validation_error")
    req = _lock(db, facility.id, request_id)
    if req.status not in OPEN_REQUEST_STATUSES:
        raise Conflict(f"This request is already {req.status}.", code="request_closed")
    req.status = status
    if staff_note:
        req.staff_note = staff_note[:1000]
    req.handled_by_user_id = actor.id
    req.handled_at = clock.now()
    db.flush()
    audit(
        db,
        action=f"booking_request.{status}",
        entity_type="booking_request",
        entity_id=req.id,
        actor=actor,
        facility_id=facility.id,
        details={"reference": req.reference, "note": staff_note},
    )
    return req


def book(
    db: Session,
    facility: Facility,
    request_id: uuid.UUID,
    principal: Principal,
    *,
    court_id: uuid.UUID | None,
    payment_method: str = "pay_later",
    payment_reference: str | None = None,
):
    """Staff confirm: create the real booking (reception rules) on the asked court, or the first free one."""
    req = _lock(db, facility.id, request_id)
    if req.status not in OPEN_REQUEST_STATUSES:
        raise Conflict(f"This request is already {req.status}.", code="request_closed")
    courts: list[Court] = facilities.list_courts(db, facility.id)
    wanted = court_id or req.court_id
    candidates = [c for c in courts if wanted is None or c.id == wanted]
    if not candidates:
        raise NotFound("Court not found.", code="court_not_found")
    last: AppError | None = None
    booking = None
    for court in candidates:
        try:
            with db.begin_nested():
                booking = workflows.staff_booking(
                    db,
                    facility,
                    principal,
                    court_id=court.id,
                    start_at=req.start_at,
                    duration_minutes=req.duration_minutes,
                    source="phone",
                    customer_id=req.customer_id,
                    name=req.name,
                    payment_method=payment_method,
                    payment_reference=payment_reference,
                    notes=f"From request {req.reference}" + (f" · {req.note}" if req.note else ""),
                )
            break
        except AppError as exc:  # this court is taken: try the next one for "any court" requests
            last = exc
    if booking is None:
        assert last is not None
        raise last
    req.status, req.booking_id = "booked", booking.id
    req.court_id = booking.court_id
    req.handled_by_user_id, req.handled_at = principal.id, clock.now()
    db.flush()
    audit(
        db,
        action="booking_request.booked",
        entity_type="booking_request",
        entity_id=req.id,
        actor=principal.actor,
        facility_id=facility.id,
        details={"reference": req.reference, "booking_reference": booking.reference, "court_id": str(booking.court_id)},
    )
    return req, booking


MAX_LOOKUPS_PER_PHONE_HOUR = 12
MAX_LOOKUPS_PER_IP_HOUR = 40


@dataclass
class LookupRow:
    kind: str  # "booking" (we hold the court) or "request" (waiting for the desk to call)
    reference: str
    court_name: str | None
    start_at: datetime
    end_at: datetime
    duration_minutes: int
    status: str
    due_paise: int | None


def lookup_by_phone(db: Session, facility: Facility, phone: str) -> list[LookupRow]:
    """Everything coming up for this number: confirmed bookings and requests the desk hasn't handled yet.

    No OTP (ADR-027), so this deliberately returns only what the player needs to recognise their own slot —
    no name, no history, no other customer data — and every attempt is counted against the limits above.
    """
    from app.modules.booking_requests.models import BookingLookup
    from app.modules.bookings.models import Booking
    from app.modules.commerce.models import Sale
    from app.modules.customers.models import Customer
    from app.modules.facilities.models import Court

    phone_e164 = normalize_phone(phone)
    now = clock.now()
    ctx = current()
    ip = ctx.ip if ctx else None
    db.execute(select(func.pg_advisory_xact_lock(func.hashtext("booking_lookup:" + phone_e164))))
    hour_ago = now - timedelta(hours=1)
    by_phone = db.scalar(
        select(func.count())
        .select_from(BookingLookup)
        .where(BookingLookup.phone_e164 == phone_e164, BookingLookup.created_at > hour_ago)
    )
    if (by_phone or 0) >= MAX_LOOKUPS_PER_PHONE_HOUR:
        raise RateLimited("Too many checks. Try again later, or call us.", code="too_many_requests", retry_after=3600)
    if ip:
        by_ip = db.scalar(
            select(func.count())
            .select_from(BookingLookup)
            .where(BookingLookup.ip == ip, BookingLookup.created_at > hour_ago)
        )
        if (by_ip or 0) >= MAX_LOOKUPS_PER_IP_HOUR:
            raise RateLimited("Too many checks from this network.", code="too_many_requests", retry_after=3600)

    rows: list[LookupRow] = []
    for booking, court_name, total, paid in db.execute(
        select(Booking, Court.name, Sale.total_paise, Sale.paid_paise)
        .join(Customer, Customer.id == Booking.customer_id)
        .join(Court, Court.id == Booking.court_id)
        .outerjoin(Sale, Sale.id == Booking.sale_id)
        .where(
            Booking.facility_id == facility.id,
            Customer.phone_e164 == phone_e164,
            Booking.status.in_(("confirmed", "checked_in")),
            Booking.end_at >= now,
        )
        .order_by(Booking.start_at)
        .limit(20)
    ).all():
        due = max(0, int(total) - int(paid)) if total is not None and paid is not None else None
        rows.append(
            LookupRow(
                kind="booking",
                reference=booking.reference,
                court_name=court_name,
                start_at=booking.start_at,
                end_at=booking.end_at,
                duration_minutes=booking.duration_minutes,
                status=booking.status,
                due_paise=due,
            )
        )
    for req, court_name in db.execute(
        select(BookingRequest, Court.name)
        .outerjoin(Court, Court.id == BookingRequest.court_id)
        .where(
            BookingRequest.facility_id == facility.id,
            BookingRequest.phone_e164 == phone_e164,
            BookingRequest.status.in_(OPEN_REQUEST_STATUSES),
            BookingRequest.end_at >= now,
        )
        .order_by(BookingRequest.start_at)
        .limit(20)
    ).all():
        rows.append(
            LookupRow(
                kind="request",
                reference=req.reference,
                court_name=court_name,
                start_at=req.start_at,
                end_at=req.end_at,
                duration_minutes=req.duration_minutes,
                status=req.status,
                due_paise=req.quoted_price_paise,
            )
        )
    rows.sort(key=lambda r: r.start_at)
    db.add(BookingLookup(facility_id=facility.id, phone_e164=phone_e164, ip=ip, found=len(rows)))
    db.flush()
    return rows

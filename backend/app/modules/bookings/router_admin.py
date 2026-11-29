"""Reception/manager booking operations."""

import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Header, Query
from fastapi.responses import JSONResponse
from sqlalchemy import func, or_, select

from app.core import clock
from app.core.ids import normalize_reference
from app.core.timeutil import local_day_bounds_utc, zone
from app.modules.bookings import service as engine
from app.modules.bookings import workflows
from app.modules.bookings.availability import day_availability
from app.modules.bookings.idempotency import run_idempotent
from app.modules.bookings.live import live_board
from app.modules.bookings.models import BOOKING_STATUSES, Booking
from app.modules.bookings.presenters import BookingPresenter, availability_out, board_out, local
from app.modules.bookings.schemas import (
    AdminBookingOut,
    AvailabilityOut,
    BookingPage,
    CheckInIn,
    CounterPaymentIn,
    LiveOut,
    ScanIn,
    StaffBookingIn,
    StaffCancelIn,
    StaffRescheduleIn,
)
from app.modules.customers.models import Customer
from app.modules.facilities.policy import get_booking_policy
from app.modules.identity.deps import CurrentFacility, DbSession, Perm
from app.modules.identity.service import Principal

router = APIRouter(prefix="/admin", tags=["admin · bookings"])


def _presenter(db: DbSession, facility, principal: Principal) -> BookingPresenter:
    return BookingPresenter(
        db, facility, get_booking_policy(db, facility.id), show_customer_contact=principal.can("customers.view")
    )


@router.get("/live", response_model=LiveOut)
def live(db: DbSession, facility: CurrentFacility, _: Perm("bookings.view")) -> LiveOut:
    tz = zone(facility.timezone)
    return LiveOut(
        now=local(clock.now(), tz),
        timezone=facility.timezone,
        courts=[board_out(b, tz) for b in live_board(db, facility)],
    )


@router.get("/availability", response_model=AvailabilityOut)
def staff_availability(
    db: DbSession,
    facility: CurrentFacility,
    _: Perm("bookings.view"),
    date_: Annotated[date, Query(alias="date")],
    duration_minutes: Annotated[int, Query(gt=0, le=480)] = 60,
    court_id: uuid.UUID | None = None,
) -> AvailabilityOut:
    policy, days = day_availability(
        db, facility, date_, duration_minutes, audience="staff", court_ids=[court_id] if court_id else None
    )
    return availability_out(facility, policy, date_, duration_minutes, days, staff=True)


@router.get("/bookings", response_model=BookingPage)
def list_bookings(
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("bookings.view"),
    date_: Annotated[date | None, Query(alias="date")] = None,
    court_id: uuid.UUID | None = None,
    status: Annotated[str | None, Query(description="comma-separated statuses")] = None,
    q: Annotated[str | None, Query(max_length=60)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> BookingPage:
    stmt = select(Booking).where(Booking.facility_id == facility.id)
    if date_ is not None:
        start, end = local_day_bounds_utc(date_, zone(facility.timezone))
        stmt = stmt.where(Booking.start_at < end, Booking.end_at > start)
    if court_id is not None:
        stmt = stmt.where(Booking.court_id == court_id)
    if status:
        wanted = [s.strip() for s in status.split(",") if s.strip() in BOOKING_STATUSES]
        stmt = stmt.where(Booking.status.in_(wanted))
    if q and q.strip():
        term = q.strip()
        digits = "".join(ch for ch in term if ch.isdigit())
        conds = [
            Booking.reference == normalize_reference(term),
            Booking.guest_name.ilike(f"%{term}%"),
            Customer.full_name.ilike(f"%{term}%"),
        ]
        if len(digits) >= 4 and principal.can("customers.view"):  # no phone-number probing without the permission
            conds.append(Customer.phone_e164.like(f"%{digits}%"))
        stmt = stmt.outerjoin(Customer, Customer.id == Booking.customer_id).where(or_(*conds))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = list(db.scalars(stmt.order_by(Booking.start_at).limit(limit).offset(offset)))
    presenter = _presenter(db, facility, principal)
    presenter.preload(rows)
    return BookingPage(items=[presenter.admin(b) for b in rows], total=total)


@router.post("/bookings", status_code=201, responses={201: {"model": AdminBookingOut}})
def create_staff_booking(
    body: StaffBookingIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("bookings.create"),
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> JSONResponse:
    def handler() -> tuple[int, dict]:
        booking = workflows.staff_booking(
            db,
            facility,
            principal,
            court_id=body.court_id,
            start_at=body.start_at,
            duration_minutes=body.duration_minutes,
            source=body.source,
            customer_id=body.customer_id,
            phone=body.phone,
            name=body.name,
            payment_method=body.payment.method if body.payment else None,
            payment_amount_paise=body.payment.amount_paise if body.payment else None,
            payment_reference=body.payment.reference if body.payment else None,
            price_override_paise=body.price_override_paise,
            override=body.override,
            notes=body.notes,
        )
        return 201, _presenter(db, facility, principal).admin(booking, details=True).model_dump(mode="json")

    status, payload = run_idempotent(
        db,
        scope=f"user:{principal.id}:create_booking",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
        handler=handler,
    )
    return JSONResponse(status_code=status, content=payload)


@router.get("/bookings/{booking_id}", response_model=AdminBookingOut)
def get_booking(
    booking_id: uuid.UUID, db: DbSession, facility: CurrentFacility, principal: Perm("bookings.view")
) -> AdminBookingOut:
    booking = engine.get_booking(db, booking_id, facility_id=facility.id)
    return _presenter(db, facility, principal).admin(booking, details=True)


def _done(db: DbSession, facility, booking: Booking, principal: Principal) -> AdminBookingOut:
    db.commit()
    return _presenter(db, facility, principal).admin(booking, details=True)


@router.post("/bookings/{booking_id}/check-in", response_model=AdminBookingOut)
def check_in(
    booking_id: uuid.UUID,
    body: CheckInIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("bookings.checkin"),
) -> AdminBookingOut:
    booking = workflows.check_in_booking(db, facility, principal, booking_id=booking_id, override=body.override)
    return _done(db, facility, booking, principal)


@router.post("/check-in/scan", response_model=AdminBookingOut)
def check_in_scan(
    body: ScanIn, db: DbSession, facility: CurrentFacility, principal: Perm("bookings.checkin")
) -> AdminBookingOut:
    booking = workflows.check_in_booking(db, facility, principal, scan_payload=body.payload, override=body.override)
    return _done(db, facility, booking, principal)


@router.post("/bookings/{booking_id}/check-out", response_model=AdminBookingOut)
def check_out(
    booking_id: uuid.UUID, db: DbSession, facility: CurrentFacility, principal: Perm("bookings.checkin")
) -> AdminBookingOut:
    booking = engine.get_booking(db, booking_id, facility_id=facility.id, lock=True)
    engine.check_out(db, booking, principal.actor)
    return _done(db, facility, booking, principal)


@router.post("/bookings/{booking_id}/no-show", response_model=AdminBookingOut)
def no_show(
    booking_id: uuid.UUID, db: DbSession, facility: CurrentFacility, principal: Perm("bookings.checkin")
) -> AdminBookingOut:
    booking = engine.get_booking(db, booking_id, facility_id=facility.id, lock=True)
    engine.mark_no_show(db, booking, principal.actor, policy=get_booking_policy(db, facility.id))
    return _done(db, facility, booking, principal)


@router.post("/bookings/{booking_id}/cancel", response_model=AdminBookingOut)
def cancel(
    booking_id: uuid.UUID,
    body: StaffCancelIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("bookings.cancel"),
) -> AdminBookingOut:
    booking = workflows.cancel_by_staff(
        db,
        facility,
        principal,
        booking_id,
        reason=body.reason,
        refund_mode=body.refund_mode,
        refund_amount_paise=body.refund_amount_paise,
    )
    return _done(db, facility, booking, principal)


@router.post("/bookings/{booking_id}/reschedule", response_model=AdminBookingOut)
def reschedule(
    booking_id: uuid.UUID,
    body: StaffRescheduleIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("bookings.update"),
) -> AdminBookingOut:
    booking = workflows.reschedule_booking(
        db,
        facility,
        principal,
        booking_id,
        court_id=body.court_id,
        start_at=body.start_at,
        duration_minutes=body.duration_minutes,
        audience="staff",
        override=body.override,
        price_override_paise=body.price_override_paise,
    )
    return _done(db, facility, booking, principal)


@router.post("/bookings/{booking_id}/payments", response_model=AdminBookingOut)
def collect_payment(
    booking_id: uuid.UUID,
    body: CounterPaymentIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("payments.collect"),
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> JSONResponse:
    def handler() -> tuple[int, dict]:
        booking = workflows.collect_payment(
            db,
            facility,
            principal,
            booking_id,
            method=body.method,
            amount_paise=body.amount_paise,
            reference=body.reference,
        )
        return 200, _presenter(db, facility, principal).admin(booking, details=True).model_dump(mode="json")

    status, payload = run_idempotent(
        db,
        scope=f"user:{principal.id}:collect:{booking_id}",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
        handler=handler,
    )
    return JSONResponse(status_code=status, content=payload)


@router.post("/maintenance/expire-holds")
def run_sweeper(db: DbSession, _: Perm("settings.manage")) -> dict[str, int]:
    counts = engine.sweep(db)
    db.commit()
    return counts

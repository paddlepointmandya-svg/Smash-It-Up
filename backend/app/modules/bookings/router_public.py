"""Public (no auth) and customer (/me) endpoints. No ``from __future__ import annotations`` (FastAPI deps)."""

import uuid
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Header, Query, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.core import clock
from app.core.errors import NotFound
from app.core.timeutil import zone
from app.modules.bookings import workflows
from app.modules.bookings.availability import day_availability
from app.modules.bookings.idempotency import run_idempotent
from app.modules.bookings.live import live_board
from app.modules.bookings.models import Booking
from app.modules.bookings.presenters import (
    BookingPresenter,
    availability_out,
    facility_public,
    public_status,
)
from app.modules.bookings.schemas import (
    AvailabilityOut,
    BookingOut,
    CancelIn,
    CheckoutOut,
    CourtStatusOut,
    CreateBookingIn,
    FacilityPublicOut,
    PaymentInitOut,
    QrResolveOut,
    RescheduleIn,
)
from app.modules.customers.models import Customer
from app.modules.customers.service import mask_phone
from app.modules.facilities import service as facilities
from app.modules.facilities.policy import get_booking_policy
from app.modules.identity.deps import CurrentFacility, CustomerPrincipal, DbSession
from app.modules.qr import service as qr_service

public_router = APIRouter(prefix="/public", tags=["public"])
me_router = APIRouter(prefix="/me", tags=["customer"])


# --- public -------------------------------------------------------------------------------------------
@public_router.get("/facilities/{slug}", response_model=FacilityPublicOut)
def get_facility(slug: str, db: DbSession) -> FacilityPublicOut:
    facility = facilities.get_facility_by_slug(db, slug)
    return facility_public(facility, facilities.list_courts(db, facility.id), get_booking_policy(db, facility.id))


@public_router.get("/facilities/{slug}/availability", response_model=AvailabilityOut)
def get_availability(
    slug: str,
    db: DbSession,
    date_: Annotated[date, Query(alias="date")],
    duration_minutes: Annotated[int, Query(gt=0, le=480)] = 60,
    court_id: uuid.UUID | None = None,
) -> AvailabilityOut:
    facility = facilities.get_facility_by_slug(db, slug)
    policy, days = day_availability(
        db, facility, date_, duration_minutes, audience="customer", court_ids=[court_id] if court_id else None
    )
    return availability_out(facility, policy, date_, duration_minutes, days, staff=False)


@public_router.get("/facilities/{slug}/court-status", response_model=list[CourtStatusOut])
def get_court_status(slug: str, db: DbSession) -> list[CourtStatusOut]:
    facility = facilities.get_facility_by_slug(db, slug)
    tz = zone(facility.timezone)
    return [public_status(b, tz) for b in live_board(db, facility) if b.court.online_booking_enabled]


@public_router.get("/qr/{code}", response_model=QrResolveOut)
def resolve_qr(code: str, db: DbSession) -> QrResolveOut:
    qr, facility, court = qr_service.resolve_scan(db, code)
    db.commit()  # persist the scan counter
    return QrResolveOut(
        kind=qr.kind,
        facility_slug=facility.slug,
        court_id=court.id if court else None,
        court_slug=court.slug if court else None,
        court_name=court.name if court else None,
        code=qr.code,
    )


def _signed_booking(db: DbSession, reference: str, k: str | None) -> Booking:
    booking = db.scalar(select(Booking).where(Booking.reference == reference.upper()))
    if booking is None or not qr_service.verify_booking_token(booking, k):
        raise NotFound("Booking not found.", code="booking_not_found")
    return booking


@public_router.get("/bookings/{reference}", response_model=BookingOut)
def view_booking(
    reference: str,
    db: DbSession,
    k: str | None = None,
    x_booking_key: Annotated[str | None, Header()] = None,
) -> BookingOut:
    booking = _signed_booking(db, reference, x_booking_key or k)
    facility = db.get(facilities.Facility, booking.facility_id)
    presenter = BookingPresenter(db, facility, get_booking_policy(db, facility.id))  # type: ignore[arg-type]
    out = presenter.customer(booking)
    return out.model_copy(update={"can_cancel": False, "can_reschedule": False})  # actions need sign-in


@public_router.get("/bookings/{reference}/qr.svg")
def booking_qr(
    reference: str,
    db: DbSession,
    k: str | None = None,
    x_booking_key: Annotated[str | None, Header()] = None,
) -> Response:
    booking = _signed_booking(db, reference, x_booking_key or k)
    return Response(
        qr_service.render(qr_service.booking_url(booking), "svg", 8),
        media_type="image/svg+xml",
        headers={"Cache-Control": "private, max-age=3600"},
    )


# --- customer (/me) ------------------------------------------------------------------------------------
class ProfileOut(BaseModel):
    id: uuid.UUID
    full_name: str | None
    phone_masked: str | None
    email: str | None
    marketing_opt_in: bool
    whatsapp_opt_in: bool


class ProfilePatch(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=120)
    email: str | None = Field(default=None, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    marketing_opt_in: bool | None = None
    whatsapp_opt_in: bool | None = None


def _profile(c: Customer) -> ProfileOut:
    return ProfileOut(
        id=c.id,
        full_name=c.full_name,
        phone_masked=mask_phone(c.phone_e164),
        email=c.email,
        marketing_opt_in=c.marketing_opt_in,
        whatsapp_opt_in=c.whatsapp_opt_in,
    )


@me_router.get("", response_model=ProfileOut)
def get_profile(db: DbSession, principal: CustomerPrincipal) -> ProfileOut:
    customer = db.get(Customer, principal.id)
    assert customer is not None
    return _profile(customer)


@me_router.patch("", response_model=ProfileOut)
def update_profile(body: ProfilePatch, db: DbSession, principal: CustomerPrincipal) -> ProfileOut:
    customer = db.get(Customer, principal.id)
    assert customer is not None
    for key, value in body.model_dump(exclude_unset=True).items():
        setattr(customer, key, value.strip() if isinstance(value, str) else value)
    db.commit()
    return _profile(customer)


@me_router.get("/bookings", response_model=list[BookingOut])
def my_bookings(
    db: DbSession,
    facility: CurrentFacility,
    principal: CustomerPrincipal,
    scope: Literal["upcoming", "past", "all"] = "upcoming",
) -> list[BookingOut]:
    now = clock.now()
    stmt = select(Booking).where(Booking.customer_id == principal.id, Booking.facility_id == facility.id)
    if scope == "upcoming":
        stmt = stmt.where(Booking.end_at > now, Booking.status.in_(("held", "confirmed", "checked_in")))
        stmt = stmt.order_by(Booking.start_at)
    elif scope == "past":
        finished = Booking.status.in_(("cancelled", "expired", "no_show", "completed"))
        stmt = stmt.where((Booking.end_at <= now) | finished)
        stmt = stmt.order_by(Booking.start_at.desc())
    else:
        stmt = stmt.order_by(Booking.start_at.desc())
    rows = list(db.scalars(stmt.limit(100)))
    presenter = BookingPresenter(db, facility, get_booking_policy(db, facility.id))
    presenter.preload(rows)
    return [presenter.customer(b) for b in rows]


def _checkout_out(db: DbSession, facility, start: workflows.CheckoutStart) -> CheckoutOut:
    presenter = BookingPresenter(db, facility, get_booking_policy(db, facility.id))
    payment = None
    if start.payment is not None and start.order is not None:
        payment = PaymentInitOut(
            id=start.payment.id,
            provider=start.payment.provider,
            amount_paise=start.payment.amount_paise,
            checkout=start.order.checkout,
        )
    return CheckoutOut(booking=presenter.customer(start.booking), payment=payment)


@me_router.post("/bookings", status_code=201, responses={201: {"model": CheckoutOut}})
def create_my_booking(
    body: CreateBookingIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: CustomerPrincipal,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> JSONResponse:
    def handler() -> tuple[int, dict]:
        start = workflows.customer_booking(
            db,
            facility,
            principal,
            court_id=body.court_id,
            start_at=body.start_at,
            duration_minutes=body.duration_minutes,
            source=body.source,
            qr_code=body.qr_code,
            customer_note=body.customer_note,
        )
        return 201, _checkout_out(db, facility, start).model_dump(mode="json")

    status, payload = run_idempotent(
        db,
        scope=f"customer:{principal.id}:create_booking",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
        handler=handler,
    )
    return JSONResponse(status_code=status, content=payload)


@me_router.get("/bookings/{booking_id}", response_model=BookingOut)
def my_booking(
    booking_id: uuid.UUID, db: DbSession, facility: CurrentFacility, principal: CustomerPrincipal
) -> BookingOut:
    booking = workflows.owned_booking(db, principal, booking_id, facility=facility)
    return BookingPresenter(db, facility, get_booking_policy(db, facility.id)).customer(booking)


@me_router.post("/bookings/{booking_id}/payments", response_model=CheckoutOut)
def retry_payment(
    booking_id: uuid.UUID, db: DbSession, facility: CurrentFacility, principal: CustomerPrincipal
) -> CheckoutOut:
    start = workflows.retry_customer_payment(db, facility, principal, booking_id)
    out = _checkout_out(db, facility, start)
    db.commit()
    return out


@me_router.post("/bookings/{booking_id}/cancel", response_model=BookingOut)
def cancel_my_booking(
    booking_id: uuid.UUID, body: CancelIn, db: DbSession, facility: CurrentFacility, principal: CustomerPrincipal
) -> BookingOut:
    booking = workflows.cancel_by_customer(db, facility, principal, booking_id, body.reason)
    db.commit()
    return BookingPresenter(db, facility, get_booking_policy(db, facility.id)).customer(booking)


@me_router.post("/bookings/{booking_id}/reschedule", response_model=BookingOut)
def reschedule_my_booking(
    booking_id: uuid.UUID, body: RescheduleIn, db: DbSession, facility: CurrentFacility, principal: CustomerPrincipal
) -> BookingOut:
    booking = workflows.reschedule_booking(
        db,
        facility,
        principal,
        booking_id,
        court_id=body.court_id,
        start_at=body.start_at,
        duration_minutes=body.duration_minutes,
        audience="customer",
    )
    db.commit()
    return BookingPresenter(db, facility, get_booking_policy(db, facility.id)).customer(booking)

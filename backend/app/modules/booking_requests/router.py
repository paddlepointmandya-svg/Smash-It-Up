"""Booking requests: public submit, staff inbox (call back → book)."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy import select

from app.core.timeutil import zone
from app.modules.booking_requests import service
from app.modules.booking_requests.models import OPEN_REQUEST_STATUSES, BookingRequest
from app.modules.booking_requests.schemas import (
    BookIn,
    LookupIn,
    LookupOut,
    LookupRowOut,
    MarkIn,
    RequestCount,
    RequestIn,
    RequestOut,
    RequestReceipt,
)
from app.modules.bookings.availability import day_availability
from app.modules.bookings.models import Booking
from app.modules.customers.service import normalize_phone
from app.modules.facilities import service as facilities
from app.modules.facilities.models import Court
from app.modules.identity.deps import CurrentFacility, DbSession, Perm

public_router = APIRouter(prefix="/public", tags=["public · booking requests"])
router = APIRouter(prefix="/admin", tags=["admin · booking requests"])


@public_router.post("/facilities/{slug}/my-bookings", response_model=LookupOut)
def my_bookings(slug: str, body: LookupIn, db: DbSession) -> LookupOut:
    """Check your own slots with just your number — no code to wait for (ADR-027)."""
    facility = facilities.get_facility_by_slug(db, slug)
    rows = service.lookup_by_phone(db, facility, body.phone)
    phone = normalize_phone(body.phone)
    db.commit()  # the attempt is recorded even when nothing is found, so the limits can't be side-stepped
    return LookupOut(
        phone_masked=f"{phone[:3]}·····{phone[-4:]}",
        rows=[LookupRowOut(**r.__dict__) for r in rows],
    )


@public_router.post("/facilities/{slug}/booking-requests", response_model=RequestReceipt, status_code=201)
def submit_request(slug: str, body: RequestIn, db: DbSession) -> RequestReceipt:
    facility = facilities.get_facility_by_slug(db, slug)
    req = service.create_request(
        db,
        facility,
        name=body.name,
        phone=body.phone,
        start_at=body.start_at,
        duration_minutes=body.duration_minutes,
        court_id=body.court_id,
        note=body.note,
        source=body.source,
    )
    court = db.get(Court, req.court_id) if req.court_id else None
    db.commit()
    return RequestReceipt(
        reference=req.reference,
        start_at=req.start_at,
        end_at=req.end_at,
        duration_minutes=req.duration_minutes,
        court_name=court.name if court else None,
        quoted_price_paise=req.quoted_price_paise,
    )


def _out(db: DbSession, facility, reqs: list[BookingRequest]) -> list[RequestOut]:
    courts = {c.id: c.name for c in facilities.list_courts(db, facility.id, include_inactive=True)}
    refs = {}
    ids = [r.booking_id for r in reqs if r.booking_id]
    if ids:
        refs = dict(db.execute(select(Booking.id, Booking.reference).where(Booking.id.in_(ids))).all())
    free: dict[tuple, bool] = {}
    out = []
    for r in reqs:
        slot_free = None
        if r.status in OPEN_REQUEST_STATUSES:
            key = (r.start_at, r.duration_minutes, r.court_id)
            if key not in free:
                _, days = day_availability(
                    db,
                    facility,
                    r.start_at.astimezone(zone(facility.timezone)).date(),
                    r.duration_minutes,
                    audience="staff",
                    court_ids=[r.court_id] if r.court_id else None,
                )
                free[key] = any(s.start_at == r.start_at and s.available for cd in days for s in cd.slots)
            slot_free = free[key]
        out.append(
            RequestOut(
                id=r.id,
                reference=r.reference,
                name=r.name,
                phone=r.phone_e164,
                court_id=r.court_id,
                court_name=courts.get(r.court_id) if r.court_id else None,
                start_at=r.start_at,
                end_at=r.end_at,
                duration_minutes=r.duration_minutes,
                quoted_price_paise=r.quoted_price_paise,
                note=r.note,
                status=r.status,
                staff_note=r.staff_note,
                created_at=r.created_at,
                booking_reference=refs.get(r.booking_id) if r.booking_id else None,
                slot_free=slot_free,
            )
        )
    return out


@router.get("/booking-requests", response_model=list[RequestOut])
def list_requests(
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("bookings.view", "customers.view"),
    status: Annotated[str, Query(pattern="^(open|new|contacted|booked|declined)$")] = "open",
) -> list[RequestOut]:
    return _out(db, facility, service.list_requests(db, facility.id, status=status))


@router.get("/booking-requests/count", response_model=RequestCount)
def request_count(db: DbSession, facility: CurrentFacility, principal: Perm("bookings.view")) -> RequestCount:
    return RequestCount(new=service.count_new(db, facility.id))


@router.post("/booking-requests/{request_id}/mark", response_model=RequestOut)
def mark_request(
    request_id: uuid.UUID, body: MarkIn, db: DbSession, facility: CurrentFacility, principal: Perm("bookings.create")
) -> RequestOut:
    req = service.mark(db, facility, request_id, body.status, principal.actor, staff_note=body.staff_note)
    db.commit()
    return _out(db, facility, [req])[0]


@router.post("/booking-requests/{request_id}/book", response_model=RequestOut)
def book_request(
    request_id: uuid.UUID, body: BookIn, db: DbSession, facility: CurrentFacility, principal: Perm("bookings.create")
) -> RequestOut:
    req, _booking = service.book(
        db,
        facility,
        request_id,
        principal,
        court_id=body.court_id,
        payment_method=body.payment_method,
        payment_reference=body.payment_reference,
    )
    db.commit()
    return _out(db, facility, [req])[0]

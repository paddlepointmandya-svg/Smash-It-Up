"""Venue administration: courts, operating hours, maintenance blocks, pricing rules, booking policy."""

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import BaseModel, Field

from app.core.timeutil import zone
from app.modules.bookings.presenters import local
from app.modules.bookings.schemas import (
    BlockIn,
    BlockOut,
    CourtIn,
    CourtOut,
    CourtPatch,
    HoursIn,
    HoursWindow,
    PricingRuleIn,
    PricingRuleOut,
    PricingRulePatch,
)
from app.modules.facilities import service
from app.modules.facilities.models import Court, CourtBlock, PricingRule
from app.modules.facilities.policy import BookingPolicy, get_booking_policy, set_booking_policy
from app.modules.identity.deps import CurrentFacility, DbSession, Perm
from app.modules.qr.service import ensure_default_codes

router = APIRouter(prefix="/admin", tags=["admin · venue"])


def _court_out(c: Court) -> CourtOut:
    return CourtOut(
        id=c.id,
        code=c.code,
        slug=c.slug,
        name=c.name,
        sport=c.sport,
        display_order=c.display_order,
        is_active=c.is_active,
        online_booking_enabled=c.online_booking_enabled,
        description=c.description,
    )


def _rule_out(r: PricingRule) -> PricingRuleOut:
    return PricingRuleOut(
        id=r.id,
        name=r.name,
        court_id=r.court_id,
        days_of_week=list(r.days_of_week),
        start_minute=r.start_minute,
        end_minute=r.end_minute,
        rate_per_hour_paise=r.rate_per_hour_paise,
        priority=r.priority,
        valid_from=r.valid_from,
        valid_to=r.valid_to,
        is_active=r.is_active,
    )


# --- courts ---------------------------------------------------------------------------------------------
@router.get("/courts", response_model=list[CourtOut])
def list_courts(db: DbSession, facility: CurrentFacility, _: Perm("bookings.view")) -> list[CourtOut]:
    return [_court_out(c) for c in service.list_courts(db, facility.id, include_inactive=True)]


@router.post("/courts", response_model=CourtOut, status_code=201)
def create_court(body: CourtIn, db: DbSession, facility: CurrentFacility, principal: Perm("courts.manage")) -> CourtOut:
    court = service.create_court(db, facility, body.model_dump(), principal.actor)
    ensure_default_codes(db, facility)  # every bookable court gets a scannable QR
    db.commit()
    return _court_out(court)


@router.patch("/courts/{court_id}", response_model=CourtOut)
def update_court(
    court_id: uuid.UUID, body: CourtPatch, db: DbSession, facility: CurrentFacility, principal: Perm("courts.manage")
) -> CourtOut:
    court = service.update_court(
        db, service.get_court(db, facility.id, court_id), body.model_dump(exclude_unset=True), principal.actor
    )
    db.commit()
    return _court_out(court)


@router.get("/courts/{court_id}/operating-hours", response_model=list[HoursWindow])
def get_hours(
    court_id: uuid.UUID, db: DbSession, facility: CurrentFacility, _: Perm("bookings.view")
) -> list[HoursWindow]:
    service.get_court(db, facility.id, court_id)
    return [
        HoursWindow(day_of_week=h.day_of_week, open_minute=h.open_minute, close_minute=h.close_minute)
        for h in service.get_operating_hours(db, court_id)
    ]


@router.put("/courts/{court_id}/operating-hours", response_model=list[HoursWindow])
def put_hours(
    court_id: uuid.UUID, body: HoursIn, db: DbSession, facility: CurrentFacility, principal: Perm("courts.manage")
) -> list[HoursWindow]:
    court = service.get_court(db, facility.id, court_id)
    service.set_operating_hours(
        db, court, [(w.day_of_week, w.open_minute, w.close_minute) for w in body.windows], principal.actor
    )
    db.commit()
    return body.windows


# --- maintenance blocks ---------------------------------------------------------------------------------
def _block_out(b: CourtBlock, tz) -> BlockOut:
    return BlockOut(
        id=b.id,
        court_id=b.court_id,
        start_at=local(b.start_at, tz),
        end_at=local(b.end_at, tz),
        reason=b.reason,
        note=b.note,
        created_at=local(b.created_at, tz),
    )


@router.get("/court-blocks", response_model=list[BlockOut])
def list_blocks(
    db: DbSession,
    facility: CurrentFacility,
    _: Perm("bookings.view"),
    start: Annotated[datetime, Query(alias="from")],
    end: Annotated[datetime, Query(alias="to")],
) -> list[BlockOut]:
    tz = zone(facility.timezone)
    return [_block_out(b, tz) for b in service.list_blocks(db, facility.id, start, end)]


@router.post("/court-blocks", response_model=BlockOut, status_code=201)
def create_block(body: BlockIn, db: DbSession, facility: CurrentFacility, principal: Perm("courts.manage")) -> BlockOut:
    block = service.create_block(
        db,
        facility,
        court_id=body.court_id,
        start_at=body.start_at,
        end_at=body.end_at,
        reason=body.reason,
        note=body.note,
        actor=principal.actor,
    )
    db.commit()
    return _block_out(block, zone(facility.timezone))


@router.post("/court-blocks/{block_id}/cancel", response_model=BlockOut)
def cancel_block(
    block_id: uuid.UUID, db: DbSession, facility: CurrentFacility, principal: Perm("courts.manage")
) -> BlockOut:
    block = service.cancel_block(db, facility, block_id, principal.actor)
    db.commit()
    return _block_out(block, zone(facility.timezone))


# --- pricing --------------------------------------------------------------------------------------------
@router.get("/pricing-rules", response_model=list[PricingRuleOut])
def list_rules(db: DbSession, facility: CurrentFacility, _: Perm("bookings.view")) -> list[PricingRuleOut]:
    return [_rule_out(r) for r in service.list_rules(db, facility.id)]


@router.post("/pricing-rules", response_model=PricingRuleOut, status_code=201)
def create_rule(
    body: PricingRuleIn, db: DbSession, facility: CurrentFacility, principal: Perm("pricing.manage")
) -> PricingRuleOut:
    rule = service.create_rule(db, facility, body.model_dump(), principal.actor)
    db.commit()
    return _rule_out(rule)


@router.patch("/pricing-rules/{rule_id}", response_model=PricingRuleOut)
def update_rule(
    rule_id: uuid.UUID,
    body: PricingRulePatch,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("pricing.manage"),
) -> PricingRuleOut:
    rule = service.update_rule(db, facility, rule_id, body.model_dump(exclude_unset=True), principal.actor)
    db.commit()
    return _rule_out(rule)


@router.delete("/pricing-rules/{rule_id}", response_model=PricingRuleOut)
def deactivate_rule(
    rule_id: uuid.UUID, db: DbSession, facility: CurrentFacility, principal: Perm("pricing.manage")
) -> PricingRuleOut:
    rule = service.update_rule(db, facility, rule_id, {"is_active": False}, principal.actor)
    db.commit()
    return _rule_out(rule)


# --- booking policy -------------------------------------------------------------------------------------
@router.get("/settings/booking-policy", response_model=BookingPolicy)
def get_policy(db: DbSession, facility: CurrentFacility, _: Perm("bookings.view")) -> BookingPolicy:
    return get_booking_policy(db, facility.id)


@router.put("/settings/booking-policy", response_model=BookingPolicy)
def put_policy(
    body: BookingPolicy, db: DbSession, facility: CurrentFacility, principal: Perm("settings.manage")
) -> BookingPolicy:
    from app.modules.audit.service import record as audit

    before = get_booking_policy(db, facility.id).model_dump()
    policy = set_booking_policy(db, facility.id, body, user_id=principal.id)
    audit(
        db,
        action="settings.booking_policy_updated",
        entity_type="facility",
        entity_id=facility.id,
        actor=principal.actor,
        facility_id=facility.id,
        details={"changed": {k: v for k, v in body.model_dump().items() if before.get(k) != v}},
    )
    db.commit()
    return policy


# --- venue details --------------------------------------------------------------------------------------
class VenueDetails(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    legal_name: str | None = Field(default=None, max_length=200)
    phone: str | None = Field(default=None, max_length=20)
    email: str | None = Field(default=None, max_length=254)
    address_line1: str | None = Field(default=None, max_length=200)
    address_line2: str | None = Field(default=None, max_length=200)
    city: str | None = Field(default=None, max_length=80)
    state: str | None = Field(default=None, max_length=80)
    postal_code: str | None = Field(default=None, max_length=12)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    gstin: str | None = Field(default=None, max_length=15)


_VENUE_FIELDS = tuple(VenueDetails.model_fields)


@router.get("/settings/venue", response_model=VenueDetails)
def get_venue(facility: CurrentFacility, _: Perm("bookings.view")) -> VenueDetails:
    return VenueDetails.model_validate({f: getattr(facility, f) for f in _VENUE_FIELDS})


@router.put("/settings/venue", response_model=VenueDetails)
def put_venue(
    body: VenueDetails, db: DbSession, facility: CurrentFacility, principal: Perm("settings.manage")
) -> VenueDetails:
    """Name, contact (shown to players: "Call to book"), address (maps link) and GSTIN."""
    from app.modules.audit.service import record as audit
    from app.modules.customers.service import normalize_phone

    data = body.model_dump()
    for key, value in data.items():
        data[key] = value.strip() or None if isinstance(value, str) else value
    if data["phone"]:
        data["phone"] = normalize_phone(data["phone"])
    data["name"] = data["name"] or facility.name
    before = {f: str(getattr(facility, f)) if getattr(facility, f) is not None else None for f in _VENUE_FIELDS}
    for key, value in data.items():
        setattr(facility, key, value)
    db.flush()
    audit(
        db,
        action="settings.venue_updated",
        entity_type="facility",
        entity_id=facility.id,
        actor=principal.actor,
        facility_id=facility.id,
        details={"before": before, "after": {k: str(v) if v is not None else None for k, v in data.items()}},
    )
    db.commit()
    return VenueDetails.model_validate({f: getattr(facility, f) for f in _VENUE_FIELDS})

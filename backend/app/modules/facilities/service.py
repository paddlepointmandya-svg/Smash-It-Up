"""Facilities: lookup, courts, operating hours, maintenance blocks and pricing rules."""

from __future__ import annotations

import uuid
from collections import defaultdict
from collections.abc import Iterable
from datetime import date, datetime
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core import clock
from app.core.config import get_settings
from app.core.errors import Conflict, NotFound, RuleViolation
from app.core.timeutil import to_utc
from app.models.base import BLOCKING_BOOKING_STATUSES
from app.modules.audit.service import Actor
from app.modules.audit.service import record as audit
from app.modules.facilities.models import Court, CourtBlock, CourtOperatingHours, Facility, PricingRule


def constraint_name(exc: IntegrityError) -> str | None:
    diag = getattr(exc.orig, "diag", None)
    return getattr(diag, "constraint_name", None)


# --- Facility -----------------------------------------------------------------------------------------
def get_facility_by_slug(db: Session, slug: str) -> Facility:
    facility = db.scalar(select(Facility).where(Facility.slug == slug, Facility.is_active.is_(True)))
    if facility is None:
        raise NotFound("Facility not found.", code="facility_not_found")
    return facility


def resolve_facility(db: Session, slug: str | None) -> Facility:
    return get_facility_by_slug(db, slug or get_settings().default_facility_slug)


# --- Courts -------------------------------------------------------------------------------------------
def list_courts(db: Session, facility_id: uuid.UUID, *, include_inactive: bool = False) -> list[Court]:
    stmt = select(Court).where(Court.facility_id == facility_id)
    if not include_inactive:
        stmt = stmt.where(Court.is_active.is_(True))
    return list(db.scalars(stmt.order_by(Court.display_order, Court.name)))


def get_court(db: Session, facility_id: uuid.UUID, court_id: uuid.UUID) -> Court:
    court = db.scalar(select(Court).where(Court.id == court_id, Court.facility_id == facility_id))
    if court is None:
        raise NotFound("Court not found.", code="court_not_found")
    return court


def lock_court(db: Session, facility_id: uuid.UUID, court_id: uuid.UUID) -> Court:
    """Serialise every occupancy change on this court (FOR NO KEY UPDATE; ADR-003)."""
    court = db.scalar(
        select(Court).where(Court.id == court_id, Court.facility_id == facility_id).with_for_update(key_share=True)
    )
    if court is None:
        raise NotFound("Court not found.", code="court_not_found")
    return court


def create_court(db: Session, facility: Facility, data: dict[str, Any], actor: Actor) -> Court:
    court = Court(id=uuid.uuid4(), facility_id=facility.id, **data)
    db.add(court)
    try:
        with db.begin_nested():
            db.flush()
    except IntegrityError as exc:
        raise Conflict("A court with this code or slug already exists.", code="court_exists") from exc
    audit(
        db,
        action="court.created",
        entity_type="court",
        entity_id=court.id,
        actor=actor,
        facility_id=facility.id,
        details={k: str(v) for k, v in data.items()},
    )
    return court


def update_court(db: Session, court: Court, data: dict[str, Any], actor: Actor) -> Court:
    for key, value in data.items():
        setattr(court, key, value)
    try:
        with db.begin_nested():
            db.flush()
    except IntegrityError as exc:
        raise Conflict("A court with this code or slug already exists.", code="court_exists") from exc
    audit(
        db,
        action="court.updated",
        entity_type="court",
        entity_id=court.id,
        actor=actor,
        facility_id=court.facility_id,
        details={k: str(v) for k, v in data.items()},
    )
    return court


# --- Operating hours ----------------------------------------------------------------------------------
def set_operating_hours(
    db: Session, court: Court, windows: Iterable[tuple[int, int, int]], actor: Actor
) -> list[CourtOperatingHours]:
    """Replace the weekly schedule. ``windows`` = (day_of_week, open_minute, close_minute)."""
    db.execute(delete(CourtOperatingHours).where(CourtOperatingHours.court_id == court.id))
    rows = [CourtOperatingHours(court_id=court.id, day_of_week=d, open_minute=o, close_minute=c) for d, o, c in windows]
    db.add_all(rows)
    try:
        with db.begin_nested():
            db.flush()
    except IntegrityError as exc:
        raise RuleViolation("Opening windows overlap on the same day.", code="overlapping_hours") from exc
    audit(
        db,
        action="court.hours_set",
        entity_type="court",
        entity_id=court.id,
        actor=actor,
        facility_id=court.facility_id,
        details={"windows": [list(w) for w in windows]},
    )
    return rows


def get_operating_hours(db: Session, court_id: uuid.UUID) -> list[CourtOperatingHours]:
    return list(
        db.scalars(
            select(CourtOperatingHours)
            .where(CourtOperatingHours.court_id == court_id)
            .order_by(CourtOperatingHours.day_of_week, CourtOperatingHours.open_minute)
        )
    )


def operating_windows(db: Session, court_ids: list[uuid.UUID], day: date) -> dict[uuid.UUID, list[tuple[int, int]]]:
    """Merged (open_minute, close_minute) windows per court for a local date; adjacent windows join."""
    if not court_ids:
        return {}
    rows = db.execute(
        select(CourtOperatingHours.court_id, CourtOperatingHours.open_minute, CourtOperatingHours.close_minute)
        .where(CourtOperatingHours.court_id.in_(court_ids), CourtOperatingHours.day_of_week == day.weekday())
        .order_by(CourtOperatingHours.court_id, CourtOperatingHours.open_minute)
    ).all()
    merged: dict[uuid.UUID, list[tuple[int, int]]] = defaultdict(list)
    for court_id, open_m, close_m in rows:
        lst = merged[court_id]
        if lst and open_m <= lst[-1][1]:
            lst[-1] = (lst[-1][0], max(lst[-1][1], close_m))
        else:
            lst.append((open_m, close_m))
    return dict(merged)


# --- Maintenance blocks -------------------------------------------------------------------------------
def create_block(
    db: Session,
    facility: Facility,
    *,
    court_id: uuid.UUID,
    start_at: datetime,
    end_at: datetime,
    reason: str,
    note: str | None,
    actor: Actor,
) -> CourtBlock:
    from app.modules.bookings.models import Booking  # local import: bookings depends on facilities

    start, end = to_utc(start_at), to_utc(end_at)
    if end <= start:
        raise RuleViolation("End must be after start.", code="validation_error")
    court = lock_court(db, facility.id, court_id)
    now = clock.now()
    conflicts = db.execute(
        select(Booking.id, Booking.reference, Booking.status, Booking.hold_expires_at).where(
            Booking.court_id == court.id,
            Booking.status.in_(BLOCKING_BOOKING_STATUSES),
            Booking.start_at < end,
            Booking.end_at > start,
        )
    ).all()
    live = [c for c in conflicts if not (c.status == "held" and c.hold_expires_at and c.hold_expires_at <= now)]
    if live:
        raise Conflict(
            "Bookings exist in that window. Reschedule or cancel them first.",
            code="block_conflicts_with_bookings",
            details={"bookings": [{"id": str(c.id), "reference": c.reference, "status": c.status} for c in live]},
        )
    block = CourtBlock(
        id=uuid.uuid4(),
        court_id=court.id,
        start_at=start,
        end_at=end,
        reason=reason,
        note=note,
        created_by_user_id=actor.id if actor.type == "user" else None,
        created_at=now,
    )
    db.add(block)
    try:
        with db.begin_nested():
            db.flush()
    except IntegrityError as exc:
        if constraint_name(exc) == "ex_court_blocks_no_overlap":
            raise Conflict("Another block already covers part of that window.", code="block_overlaps_block") from exc
        raise
    audit(
        db,
        action="court_block.created",
        entity_type="court_block",
        entity_id=block.id,
        actor=actor,
        facility_id=facility.id,
        details={"court": court.code, "start_at": start.isoformat(), "end_at": end.isoformat(), "reason": reason},
    )
    return block


def cancel_block(db: Session, facility: Facility, block_id: uuid.UUID, actor: Actor) -> CourtBlock:
    block = db.scalar(
        select(CourtBlock)
        .join(Court, Court.id == CourtBlock.court_id)
        .where(CourtBlock.id == block_id, Court.facility_id == facility.id)
        .with_for_update(of=CourtBlock)
    )
    if block is None:
        raise NotFound("Block not found.")
    if block.cancelled_at is None:
        block.cancelled_at = clock.now()
        block.cancelled_by_user_id = actor.id if actor.type == "user" else None
        audit(
            db,
            action="court_block.cancelled",
            entity_type="court_block",
            entity_id=block.id,
            actor=actor,
            facility_id=facility.id,
        )
    return block


def list_blocks(db: Session, facility_id: uuid.UUID, start: datetime, end: datetime) -> list[CourtBlock]:
    return list(
        db.scalars(
            select(CourtBlock)
            .join(Court, Court.id == CourtBlock.court_id)
            .where(
                Court.facility_id == facility_id,
                CourtBlock.cancelled_at.is_(None),
                CourtBlock.start_at < to_utc(end),
                CourtBlock.end_at > to_utc(start),
            )
            .order_by(CourtBlock.start_at)
        )
    )


# --- Pricing rules ------------------------------------------------------------------------------------
def load_active_rules(db: Session, facility_id: uuid.UUID) -> list[PricingRule]:
    return list(
        db.scalars(select(PricingRule).where(PricingRule.facility_id == facility_id, PricingRule.is_active.is_(True)))
    )


def list_rules(db: Session, facility_id: uuid.UUID) -> list[PricingRule]:
    return list(
        db.scalars(
            select(PricingRule)
            .where(PricingRule.facility_id == facility_id)
            .order_by(PricingRule.is_active.desc(), PricingRule.priority.desc(), PricingRule.start_minute)
        )
    )


def _validate_rule(data: dict[str, Any]) -> None:
    days = data.get("days_of_week")
    if days is not None and (not days or any(d < 0 or d > 6 for d in days)):
        raise RuleViolation("days_of_week must be values 0 (Mon) … 6 (Sun).", code="validation_error")
    s, e = data.get("start_minute"), data.get("end_minute")
    if s is not None and e is not None and not (0 <= s < e <= 1440):
        raise RuleViolation("Pricing window must satisfy 0 ≤ start < end ≤ 1440.", code="validation_error")
    for key in ("start_minute", "end_minute"):
        if data.get(key) is not None and data[key] % 15:
            raise RuleViolation("Pricing windows must start/end on 15-minute boundaries.", code="validation_error")
    valid_from, valid_to = data.get("valid_from"), data.get("valid_to")
    if valid_from is not None and valid_to is not None and valid_from > valid_to:
        raise RuleViolation("valid_from must be on or before valid_to.", code="validation_error")
    rate = data.get("rate_per_hour_paise")
    if rate is not None and rate <= 0:
        raise RuleViolation("Rate must be positive.", code="validation_error")


def create_rule(db: Session, facility: Facility, data: dict[str, Any], actor: Actor) -> PricingRule:
    _validate_rule(data)
    if data.get("court_id"):
        get_court(db, facility.id, data["court_id"])
    rule = PricingRule(id=uuid.uuid4(), facility_id=facility.id, **data)
    db.add(rule)
    db.flush()
    audit(
        db,
        action="pricing_rule.created",
        entity_type="pricing_rule",
        entity_id=rule.id,
        actor=actor,
        facility_id=facility.id,
        details={k: str(v) for k, v in data.items()},
    )
    return rule


def update_rule(db: Session, facility: Facility, rule_id: uuid.UUID, data: dict[str, Any], actor: Actor) -> PricingRule:
    rule = db.scalar(select(PricingRule).where(PricingRule.id == rule_id, PricingRule.facility_id == facility.id))
    if rule is None:
        raise NotFound("Pricing rule not found.")
    merged = {
        "days_of_week": data.get("days_of_week", rule.days_of_week),
        "start_minute": data.get("start_minute", rule.start_minute),
        "end_minute": data.get("end_minute", rule.end_minute),
        "valid_from": data.get("valid_from", rule.valid_from),
        "valid_to": data.get("valid_to", rule.valid_to),
        "rate_per_hour_paise": data.get("rate_per_hour_paise", rule.rate_per_hour_paise),
    }
    _validate_rule(merged)
    for key, value in data.items():
        setattr(rule, key, value)
    db.flush()
    audit(
        db,
        action="pricing_rule.updated",
        entity_type="pricing_rule",
        entity_id=rule.id,
        actor=actor,
        facility_id=facility.id,
        details={k: str(v) for k, v in data.items()},
    )
    return rule

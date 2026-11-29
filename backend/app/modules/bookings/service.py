"""Booking engine — slot validation, holds, lifecycle transitions, reschedules and the sweeper.

Money is NOT handled here (see ``workflows.py``). Every occupancy change takes the court row lock first
(ADR-003); the ``ex_bookings_court_no_overlap`` exclusion constraint is the final guarantee.
Functions flush; the entrypoint commits.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core import clock
from app.core.errors import Conflict, Forbidden, NotFound, RuleViolation
from app.core.ids import booking_reference, normalize_reference
from app.core.timeutil import floor_to_grid, minute_of_day, to_utc, zone
from app.models.base import BLOCKING_BOOKING_STATUSES
from app.modules.audit.service import SYSTEM_ACTOR, Actor
from app.modules.audit.service import record as audit
from app.modules.bookings.models import Booking, BookingStatusHistory
from app.modules.commerce.models import Sale
from app.modules.commerce.service import balances
from app.modules.customers.models import Customer
from app.modules.facilities import service as facilities
from app.modules.facilities.models import Court, CourtBlock, Facility
from app.modules.facilities.policy import BookingPolicy, get_booking_policy
from app.modules.facilities.pricing import PriceQuote, quote_price

Audience = Literal["customer", "staff"]

TRANSITIONS: dict[str, frozenset[str]] = {
    "held": frozenset({"confirmed", "expired", "cancelled"}),
    "expired": frozenset({"confirmed"}),  # late payment, only if the slot is still free
    "confirmed": frozenset({"checked_in", "cancelled", "no_show", "completed"}),
    "checked_in": frozenset({"completed"}),
}
OVERLAP_CONSTRAINT = "ex_bookings_court_no_overlap"


@dataclass(frozen=True)
class ValidatedSlot:
    court: Court
    start: datetime
    end: datetime
    quote: PriceQuote


# --- helpers ------------------------------------------------------------------------------------------
def _history(db: Session, booking: Booking, frm: str | None, to: str, actor: Actor, reason: str | None) -> None:
    db.add(
        BookingStatusHistory(
            booking_id=booking.id,
            from_status=frm,
            to_status=to,
            changed_at=clock.now(),
            actor_type=actor.type,
            actor_id=actor.id,
            reason=reason,
        )
    )


def _slot_taken(exc: IntegrityError) -> bool:
    return facilities.constraint_name(exc) == OVERLAP_CONSTRAINT


def get_booking(
    db: Session, booking_id: uuid.UUID, *, facility_id: uuid.UUID | None = None, lock: bool = False
) -> Booking:
    stmt = select(Booking).where(Booking.id == booking_id)
    if facility_id is not None:
        stmt = stmt.where(Booking.facility_id == facility_id)
    if lock:  # re-read under the lock: an identity-map copy may predate it
        stmt = stmt.with_for_update().execution_options(populate_existing=True)
    booking = db.scalar(stmt)
    if booking is None:
        raise NotFound("Booking not found.", code="booking_not_found")
    return booking


def find_by_reference(db: Session, facility_id: uuid.UUID, raw: str, *, lock: bool = False) -> Booking:
    stmt = select(Booking).where(Booking.facility_id == facility_id, Booking.reference == normalize_reference(raw))
    booking = db.scalar(stmt.with_for_update() if lock else stmt)
    if booking is None:
        raise NotFound("No booking with that reference.", code="booking_not_found")
    return booking


# --- validation -----------------------------------------------------------------------------------------
def validate_slot(
    db: Session,
    facility: Facility,
    court: Court,
    start_at: datetime,
    duration_minutes: int,
    policy: BookingPolicy,
    *,
    audience: Audience,
    override: bool = False,
    now: datetime | None = None,
) -> ValidatedSlot:
    now = now or clock.now()
    start = to_utc(start_at)
    staff_override = audience == "staff" and override
    if not court.is_active or (audience == "customer" and not court.online_booking_enabled):
        raise RuleViolation("This court is not available for booking.", code="court_unavailable")
    gran = policy.slot_granularity_minutes
    if duration_minutes not in policy.allowed_durations and not (
        staff_override and duration_minutes % gran == 0 and 0 < duration_minutes <= 480
    ):
        raise RuleViolation(
            "That duration is not offered.", code="invalid_duration", details={"allowed": policy.allowed_durations}
        )
    tz = zone(facility.timezone)
    start_local = start.astimezone(tz)
    if start_local.second or start_local.microsecond or minute_of_day(start_local) % gran:
        raise RuleViolation(f"Bookings start on {gran}-minute marks.", code="invalid_slot_alignment")
    end = start + timedelta(minutes=duration_minutes)
    start_m = minute_of_day(start_local)
    end_m = start_m + duration_minutes
    windows = facilities.operating_windows(db, [court.id], start_local.date()).get(court.id, [])
    if end_m > 1440 or not any(o <= start_m and end_m <= c for o, c in windows):
        raise RuleViolation("That time is outside opening hours.", code="outside_operating_hours")
    now_local = now.astimezone(tz)
    if end <= now:
        raise RuleViolation("That time has already passed.", code="in_the_past")
    if audience == "customer":
        if start < now + timedelta(minutes=policy.min_lead_minutes):
            raise RuleViolation("That time has already started or passed.", code="in_the_past")
    elif start_local < floor_to_grid(now_local, gran) and not staff_override:
        raise RuleViolation("That time has already passed.", code="in_the_past")
    if (start_local.date() - now_local.date()).days > policy.max_advance_days and not staff_override:
        raise RuleViolation(
            f"Bookings open {policy.max_advance_days} days ahead.",
            code="too_far_in_advance",
            details={"max_advance_days": policy.max_advance_days},
        )
    blocked = db.scalar(
        select(CourtBlock.id)
        .where(
            CourtBlock.court_id == court.id,
            CourtBlock.cancelled_at.is_(None),
            CourtBlock.start_at < end,
            CourtBlock.end_at > start,
        )
        .limit(1)
    )
    if blocked:
        raise Conflict(
            "The court is closed for maintenance then.", code="slot_unavailable", details={"reason": "blocked"}
        )
    quote = quote_price(
        facilities.load_active_rules(db, facility.id),
        court_id=court.id,
        start_local=start_local,
        end_local=end.astimezone(tz),
    )
    if quote is None:
        raise RuleViolation("No price is configured for that time.", code="no_price_configured")
    return ValidatedSlot(court=court, start=start, end=end, quote=quote)


def expire_stale_holds(
    db: Session,
    *,
    now: datetime,
    court_id: uuid.UUID | None = None,
    start: datetime | None = None,
    end: datetime | None = None,
    exclude_id: uuid.UUID | None = None,
    skip_locked: bool = False,
) -> list[uuid.UUID]:
    """Mark lapsed holds expired (+ history and audit). ``skip_locked``: background sweeps leave rows that a
    request is working on (it holds the court lock and settles them itself) instead of queueing behind it."""
    cond = [Booking.status == "held", Booking.hold_expires_at <= now]
    if court_id is not None:
        cond.append(Booking.court_id == court_id)
    if start is not None and end is not None:
        cond += [Booking.start_at < end, Booking.end_at > start]
    if exclude_id is not None:
        cond.append(Booking.id != exclude_id)
    if skip_locked:
        cond = [Booking.id.in_(_lock_free_ids(db, cond)), Booking.status == "held"]
    stmt = update(Booking).where(*cond)
    ids = list(
        db.execute(
            stmt.values(status="expired", updated_at=now).returning(Booking.id),
            execution_options={"synchronize_session": False},
        ).scalars()
    )
    for booking_id in ids:
        db.add(
            BookingStatusHistory(
                booking_id=booking_id,
                from_status="held",
                to_status="expired",
                changed_at=now,
                actor_type="system",
                reason="hold_expired",
            )
        )
        audit(
            db,
            action="booking.expired",
            entity_type="booking",
            entity_id=booking_id,
            actor=SYSTEM_ACTOR,
            details={"reason": "hold_expired"},
        )
    if ids:
        db.flush()
        for booking_id in ids:  # keep identity-map objects consistent with the bulk UPDATE
            obj = db.identity_map.get(db.identity_key(Booking, booking_id))
            if obj is not None:
                db.expire(obj)
    return ids


def _lock_free_ids(db: Session, cond: list) -> list[uuid.UUID]:
    return list(db.scalars(select(Booking.id).where(*cond).order_by(Booking.id).with_for_update(skip_locked=True)))


# --- creation -------------------------------------------------------------------------------------------
def create_booking(
    db: Session,
    facility: Facility,
    *,
    court_id: uuid.UUID,
    start_at: datetime,
    duration_minutes: int,
    audience: Audience,
    actor: Actor,
    source: str,
    status: Literal["held", "confirmed"],
    customer: Customer | None = None,
    guest_name: str | None = None,
    override: bool = False,
    price_override_paise: int | None = None,
    notes: str | None = None,
    customer_note: str | None = None,
    qr_code_id: uuid.UUID | None = None,
) -> Booking:
    policy = get_booking_policy(db, facility.id)
    court = facilities.lock_court(db, facility.id, court_id)
    now = clock.now()  # after the lock wait: holds that lapsed meanwhile are free, new hold timer starts now
    slot = validate_slot(
        db, facility, court, start_at, duration_minutes, policy, audience=audience, override=override, now=now
    )
    if customer is not None and customer.is_blocked and audience == "customer":
        raise Forbidden("This account cannot book online. Please contact reception.", code="customer_blocked")
    if status == "held":
        if customer is None:
            raise RuleViolation("A held booking needs a customer.", code="validation_error")
        # Lock the customer row so concurrent holds on *different* courts cannot both pass the limit check.
        db.execute(select(Customer.id).where(Customer.id == customer.id).with_for_update(key_share=True))
        active_holds = (
            db.scalar(
                select(func.count())
                .select_from(Booking)
                .where(Booking.customer_id == customer.id, Booking.status == "held", Booking.hold_expires_at > now)
            )
            or 0
        )
        if active_holds >= policy.max_active_holds_per_customer:
            raise Conflict(
                "You already have bookings waiting for payment. Finish or cancel them first.", code="hold_limit_reached"
            )
    if customer is None and not (guest_name and guest_name.strip()):
        guest_name = "Walk-in guest"

    expire_stale_holds(db, now=now, court_id=court.id, start=slot.start, end=slot.end)

    price = slot.quote.total_paise
    total, discount = price, 0
    if price_override_paise is not None:
        if price_override_paise < 0:
            raise RuleViolation("Price cannot be negative.", code="validation_error")
        total = price_override_paise
        discount = max(0, price - total)
        price = total + discount

    booking = Booking(
        id=uuid.uuid4(),
        facility_id=facility.id,
        court_id=court.id,
        reference=booking_reference(),
        customer_id=customer.id if customer else None,
        guest_name=guest_name.strip() if guest_name else None,
        source=source,
        status=status,
        payment_status="unpaid" if total > 0 else "waived",
        start_at=slot.start,
        end_at=slot.end,
        duration_minutes=duration_minutes,
        hold_expires_at=now + timedelta(minutes=policy.hold_minutes) if status == "held" else None,
        price_paise=price,
        discount_paise=discount,
        total_paise=total,
        currency=facility.currency,
        notes=notes,
        customer_note=customer_note,
        qr_code_id=qr_code_id,
        created_by_user_id=actor.id if actor.type == "user" else None,
        confirmed_at=now if status == "confirmed" else None,
        created_at=now,
        updated_at=now,
    )
    for _attempt in range(3):
        try:
            with db.begin_nested():
                db.add(booking)
                db.flush()
            break
        except IntegrityError as exc:
            if _slot_taken(exc):
                raise Conflict(
                    "That slot was just taken. Please pick another time.",
                    code="slot_unavailable",
                    details={"reason": "booked"},
                ) from exc
            if facilities.constraint_name(exc) == "uq_bookings_reference":
                booking.reference = booking_reference()
                continue
            raise
    else:  # pragma: no cover — three reference collisions in a row is astronomically unlikely
        raise Conflict("Please retry.", code="reference_collision")

    _history(db, booking, None, status, actor, "created")
    audit(
        db,
        action="booking.created",
        entity_type="booking",
        entity_id=booking.id,
        actor=actor,
        facility_id=facility.id,
        details={
            "reference": booking.reference,
            "court": court.code,
            "start_at": slot.start.isoformat(),
            "duration_minutes": duration_minutes,
            "source": source,
            "status": status,
            "total_paise": total,
            "labels": list(slot.quote.labels),
            "price_override": price_override_paise is not None,
        },
    )
    return booking


# --- transitions ----------------------------------------------------------------------------------------
def transition(db: Session, booking: Booking, to: str, actor: Actor, *, reason: str | None = None) -> None:
    frm = booking.status
    if to not in TRANSITIONS.get(frm, frozenset()):
        raise Conflict(
            f"A {frm.replace('_', ' ')} booking cannot become {to.replace('_', ' ')}.",
            code="invalid_state_transition",
            details={"from": frm, "to": to},
        )
    now = clock.now()
    booking.status = to
    booking.updated_at = now
    if to == "confirmed":
        booking.confirmed_at = now
        booking.hold_expires_at = None
    _history(db, booking, frm, to, actor, reason)
    audit(
        db,
        action=f"booking.{to}",
        entity_type="booking",
        entity_id=booking.id,
        actor=actor,
        facility_id=booking.facility_id,
        details={"from": frm, "reason": reason, "reference": booking.reference},
    )


def _court_blocked(db: Session, court_id: uuid.UUID, start: datetime, end: datetime) -> bool:
    return (
        db.scalar(
            select(CourtBlock.id)
            .where(
                CourtBlock.court_id == court_id,
                CourtBlock.cancelled_at.is_(None),
                CourtBlock.start_at < end,
                CourtBlock.end_at > start,
            )
            .limit(1)
        )
        is not None
    )


def reoccupy_after_payment(db: Session, booking: Booking, actor: Actor, *, reason: str) -> bool:
    """Confirm a fully paid held/expired booking, re-validating the slot whenever the hold has lapsed.

    Caller contract: the court row is already locked (``lock_court``) and ``booking`` was re-read
    ``FOR UPDATE`` with ``populate_existing`` *after* that lock — lock order court → booking → sale → payment.
    Returns False when the slot can no longer be honoured; the caller must refund.
    """
    now = clock.now()
    if booking.status == "held" and booking.hold_expires_at is not None and booking.hold_expires_at > now:
        transition(db, booking, "confirmed", actor, reason=reason)  # live hold: occupancy was never lost
        return True
    if booking.status not in ("held", "expired"):
        return booking.status in ("confirmed", "checked_in")
    court = db.get(Court, booking.court_id)
    if (
        court is None
        or not court.is_active
        or booking.start_at <= now
        or _court_blocked(db, booking.court_id, booking.start_at, booking.end_at)
    ):
        if booking.status == "held":
            transition(db, booking, "expired", SYSTEM_ACTOR, reason="hold_lapsed_slot_unavailable")
        return False
    # Other customers' dead holds must not cost this paying customer the slot.
    expire_stale_holds(
        db, now=now, court_id=booking.court_id, start=booking.start_at, end=booking.end_at, exclude_id=booking.id
    )
    if booking.status == "held":  # lapsed but never displaced: nothing can overlap it (exclusion constraint)
        transition(db, booking, "confirmed", actor, reason=f"{reason}_after_hold_lapsed")
        return True
    try:
        with db.begin_nested():
            booking.status = "confirmed"
            booking.confirmed_at = now
            booking.hold_expires_at = None
            booking.updated_at = now
            db.flush()
    except IntegrityError as exc:
        if _slot_taken(exc):
            db.refresh(booking)
            return False
        raise
    _history(db, booking, "expired", "confirmed", actor, f"{reason}_reconfirmed")
    audit(
        db,
        action="booking.confirmed",
        entity_type="booking",
        entity_id=booking.id,
        actor=actor,
        facility_id=booking.facility_id,
        details={"from": "expired", "reason": f"{reason}_reconfirmed"},
    )
    return True


def change_deadline(booking: Booking, policy: BookingPolicy) -> datetime:
    """Last moment for a policy-refund cancellation or an online reschedule."""
    return booking.start_at - timedelta(minutes=policy.cancellation_cutoff_minutes)


def cancellation_refund_percent(booking: Booking, policy: BookingPolicy, *, now: datetime) -> int:
    """Share of the kept money refunded if this booking is cancelled now (a hold was never confirmed: 100 %)."""
    if booking.status == "held":
        return 100
    return (
        policy.refund_percent_before_cutoff
        if now <= change_deadline(booking, policy)
        else policy.refund_percent_after_cutoff
    )


def customer_can_cancel(booking: Booking, policy: BookingPolicy, *, now: datetime) -> bool:
    if booking.status == "held":
        return True
    if booking.status != "confirmed":
        return False
    return now <= change_deadline(booking, policy) or (policy.late_cancellation_allowed and now < booking.start_at)


def assert_customer_can_change(
    booking: Booking, policy: BookingPolicy, *, now: datetime, action: Literal["cancel", "reschedule"] = "reschedule"
) -> None:
    """Customers may cancel/move a held booking any time. A confirmed one may be moved before the cutoff, and
    cancelled before the cutoff (policy refund) or, if the venue allows, until the start (late refund, often 0)."""
    if booking.status == "confirmed":
        if action == "cancel" and customer_can_cancel(booking, policy, now=now):
            return
        deadline = change_deadline(booking, policy)
        if now > deadline:
            hours = policy.cancellation_cutoff_minutes / 60
            raise Conflict(
                f"Online changes close {hours:g} h before start. Please contact reception.",
                code="change_window_closed",
                details={"deadline": deadline.isoformat()},
            )
    elif booking.status != "held":
        raise Conflict(
            "This booking can no longer be changed online.",
            code="invalid_state_transition",
            details={"from": booking.status},
        )


def cancel(db: Session, booking: Booking, actor: Actor, *, reason: str | None) -> None:
    now = clock.now()
    transition(db, booking, "cancelled", actor, reason=reason)
    booking.cancelled_at = now
    booking.cancelled_by_type = actor.type
    booking.cancelled_by_id = actor.id
    booking.cancel_reason = (reason or "")[:200] or None


def check_in(db: Session, booking: Booking, actor: Actor, *, policy: BookingPolicy, override: bool) -> None:
    now = clock.now()
    if booking.status != "confirmed":
        raise Conflict(
            f"Only confirmed bookings can be checked in (this one is {booking.status}).",
            code="invalid_state_transition",
            details={"from": booking.status, "to": "checked_in"},
        )
    opens = booking.start_at - timedelta(minutes=policy.checkin_opens_minutes_before)
    if now >= booking.end_at or (now < opens and not override):
        raise Conflict(
            "Check-in is not open for this booking right now.",
            code="checkin_window_closed",
            details={"opens_at": opens.isoformat(), "ends_at": booking.end_at.isoformat()},
        )
    due = balance_due(db, booking)
    if due > 0 and not override:
        raise Conflict(
            "Collect payment before check-in.",
            code="payment_required",
            details={"payment_status": booking.payment_status, "balance_paise": due},
        )
    transition(db, booking, "checked_in", actor, reason="override" if override else None)
    booking.checked_in_at = now
    booking.checked_in_by_user_id = actor.id if actor.type == "user" else None


def balance_due(db: Session, booking: Booking) -> int:
    """What the customer still owes for this booking (its sale's balance; the total if no sale exists yet)."""
    sale = db.get(Sale, booking.sale_id) if booking.sale_id else None
    return balances(sale).balance_due if sale is not None else booking.total_paise


def check_out(db: Session, booking: Booking, actor: Actor) -> None:
    if booking.status != "checked_in":  # confirmed → completed is reserved for the sweeper after the session
        raise Conflict(
            "Only checked-in bookings can be checked out.",
            code="invalid_state_transition",
            details={"from": booking.status, "to": "completed"},
        )
    transition(db, booking, "completed", actor, reason="checked_out")
    booking.checked_out_at = clock.now()


def mark_no_show(db: Session, booking: Booking, actor: Actor, *, policy: BookingPolicy) -> None:
    now = clock.now()
    grace_end = booking.start_at + timedelta(minutes=policy.no_show_grace_minutes)
    if booking.status == "confirmed" and now < grace_end:
        raise Conflict(
            "No-show can be marked after the grace period.",
            code="too_early_for_no_show",
            details={"after": grace_end.isoformat()},
        )
    transition(db, booking, "no_show", actor)
    booking.no_show_at = now


def reschedule(
    db: Session,
    facility: Facility,
    booking: Booking,
    *,
    court_id: uuid.UUID,
    start_at: datetime,
    duration_minutes: int,
    actor: Actor,
    audience: Audience,
    override: bool = False,
    price_override_paise: int | None = None,
) -> tuple[int, int]:
    """Move a held/confirmed booking. Returns (old_total, new_total). Customers: equal price only.

    Caller contract: courts and then the booking are locked first (see ``workflows.reschedule_booking``).
    Staff moves keep any previously agreed discount unless ``price_override_paise`` sets a new price.
    """
    now = clock.now()
    policy = get_booking_policy(db, facility.id)
    if booking.status not in ("held", "confirmed"):
        raise Conflict(
            f"A {booking.status} booking cannot be moved.",
            code="invalid_state_transition",
            details={"from": booking.status},
        )
    if booking.status == "held" and booking.hold_expires_at is not None and booking.hold_expires_at <= now:
        raise Conflict("This hold has expired. Please book again.", code="hold_expired")
    if audience == "customer":
        if not policy.customer_can_reschedule:
            raise Forbidden("Online changes are disabled. Please contact reception.", code="reschedule_not_allowed")
        assert_customer_can_change(booking, policy, now=now)
    for cid in sorted({booking.court_id, court_id}, key=str):  # deterministic lock order → no deadlocks
        facilities.lock_court(db, facility.id, cid)
    court = facilities.get_court(db, facility.id, court_id)
    slot = validate_slot(
        db, facility, court, start_at, duration_minutes, policy, audience=audience, override=override, now=now
    )
    if audience == "customer" and slot.quote.total_paise != booking.total_paise:
        raise Conflict(
            "Online changes must keep the same price. Please contact reception.",
            code="price_change_requires_staff",
            details={"current_paise": booking.total_paise, "new_paise": slot.quote.total_paise},
        )
    expire_stale_holds(db, now=now, court_id=court.id, start=slot.start, end=slot.end, exclude_id=booking.id)
    before = {
        "court_id": str(booking.court_id),
        "start_at": booking.start_at.isoformat(),
        "duration_minutes": booking.duration_minutes,
        "total_paise": booking.total_paise,
    }
    old_total = booking.total_paise
    try:
        with db.begin_nested():
            booking.court_id = court.id
            booking.start_at = slot.start
            booking.end_at = slot.end
            booking.duration_minutes = duration_minutes
            if audience == "staff":
                new_price = slot.quote.total_paise
                if price_override_paise is not None:  # explicit new agreed price (bookings.override)
                    discount = max(0, new_price - price_override_paise)
                    new_price = price_override_paise + discount
                else:  # keep a previously agreed discount instead of silently repricing upwards
                    discount = min(booking.discount_paise, new_price)
                booking.price_paise = new_price
                booking.discount_paise = discount
                booking.total_paise = new_price - discount
            booking.updated_at = now
            db.flush()
    except IntegrityError as exc:
        if _slot_taken(exc):
            raise Conflict(
                "That slot was just taken. Please pick another time.",
                code="slot_unavailable",
                details={"reason": "booked"},
            ) from exc
        raise
    booking.reschedule_count += 1
    _history(db, booking, booking.status, booking.status, actor, "rescheduled")
    audit(
        db,
        action="booking.rescheduled",
        entity_type="booking",
        entity_id=booking.id,
        actor=actor,
        facility_id=facility.id,
        details={
            "before": before,
            "after": {
                "court_id": str(court.id),
                "start_at": slot.start.isoformat(),
                "duration_minutes": duration_minutes,
                "total_paise": booking.total_paise,
            },
        },
    )
    return old_total, booking.total_paise


# --- sweeper --------------------------------------------------------------------------------------------
def sweep(db: Session, now: datetime | None = None) -> dict[str, int]:
    """Expire holds; finish past sessions. Safe to run any time (idempotent). Caller commits."""
    now = now or clock.now()
    expired = expire_stale_holds(db, now=now, skip_locked=True)
    completed = (
        db.execute(
            update(Booking)
            .where(Booking.id.in_(_lock_free_ids(db, [Booking.status == "checked_in", Booking.end_at <= now])))
            .values(status="completed", checked_out_at=Booking.end_at, updated_at=now)
            .returning(Booking.id),
            execution_options={"synchronize_session": False},
        )
        .scalars()
        .all()
    )
    for booking_id in completed:
        db.add(
            BookingStatusHistory(
                booking_id=booking_id,
                from_status="checked_in",
                to_status="completed",
                changed_at=now,
                actor_type="system",
                reason="session_ended",
            )
        )
        audit(
            db,
            action="booking.completed",
            entity_type="booking",
            entity_id=booking_id,
            actor=SYSTEM_ACTOR,
            details={"from": "checked_in", "reason": "session_ended"},
        )
    finished = 0
    no_shows = 0
    for facility in db.scalars(select(Facility).where(Facility.is_active.is_(True))):
        policy = get_booking_policy(db, facility.id)
        cutoff = now - timedelta(minutes=policy.no_show_grace_minutes)
        target = "completed" if policy.assume_attended_if_not_checked_in else "no_show"
        ids = (
            db.execute(
                update(Booking)
                .where(
                    Booking.id.in_(
                        _lock_free_ids(
                            db,
                            [
                                Booking.facility_id == facility.id,
                                Booking.status == "confirmed",
                                Booking.end_at <= cutoff,
                            ],
                        )
                    )
                )
                .values(status=target, updated_at=now)
                .returning(Booking.id),
                execution_options={"synchronize_session": False},
            )
            .scalars()
            .all()
        )
        for booking_id in ids:
            db.add(
                BookingStatusHistory(
                    booking_id=booking_id,
                    from_status="confirmed",
                    to_status=target,
                    changed_at=now,
                    actor_type="system",
                    reason="session_ended",
                )
            )
            audit(
                db,
                action=f"booking.{target}",
                entity_type="booking",
                entity_id=booking_id,
                actor=SYSTEM_ACTOR,
                facility_id=facility.id,
                details={"from": "confirmed", "reason": "session_ended"},
            )
        if target == "completed":
            finished += len(ids)
        else:
            no_shows += len(ids)
    db.flush()
    if expired or completed or finished or no_shows:
        audit(
            db,
            action="bookings.swept",
            entity_type="system",
            actor=SYSTEM_ACTOR,
            details={
                "expired": len(expired),
                "checked_out": len(completed),
                "completed_unchecked": finished,
                "no_shows": no_shows,
            },
        )
    return {
        "expired_holds": len(expired),
        "checked_out": len(completed),
        "completed_unchecked": finished,
        "no_shows": no_shows,
    }


__all__ = [
    "BLOCKING_BOOKING_STATUSES",
    "TRANSITIONS",
    "Audience",
    "ValidatedSlot",
    "assert_customer_can_change",
    "cancel",
    "cancellation_refund_percent",
    "change_deadline",
    "check_in",
    "check_out",
    "create_booking",
    "customer_can_cancel",
    "expire_stale_holds",
    "find_by_reference",
    "get_booking",
    "mark_no_show",
    "reoccupy_after_payment",
    "reschedule",
    "sweep",
    "transition",
    "validate_slot",
]

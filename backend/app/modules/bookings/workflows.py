"""Use cases that combine the booking engine with money (sales, payments, refunds). Routers commit.

Lock order (deadlock-free, ADR-019): court row(s) → booking row(s) → sale → payment(s).
Every function here acquires locks in that order; webhook processing does the same via ``lock_sale_bookings``.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.config import get_settings
from app.core.errors import Conflict, Forbidden, NotFound, Unauthorized
from app.core.money import percent_of
from app.core.timeutil import zone
from app.modules.audit.service import PROVIDER_ACTOR, SYSTEM_ACTOR, Actor
from app.modules.audit.service import record as audit
from app.modules.bookings import service as engine
from app.modules.bookings.models import Booking
from app.modules.commerce import service as commerce
from app.modules.commerce.models import Payment, Sale
from app.modules.commerce.providers import ProviderOrder
from app.modules.customers import service as customers
from app.modules.customers.models import Customer
from app.modules.facilities import service as facilities
from app.modules.facilities.models import Facility
from app.modules.facilities.policy import get_booking_policy
from app.modules.identity.service import Principal
from app.modules.notifications.service import get_notifier
from app.modules.qr import service as qr_service

RefundMode = Literal["none", "full", "policy", "custom"]
_BOOKING_URL_RE = re.compile(r"/booking/([A-Za-z0-9-]{6,16})")


@dataclass
class CheckoutStart:
    booking: Booking
    payment: Payment | None
    order: ProviderOrder | None


def _require(principal: Principal, permission: str) -> None:
    if not principal.can(permission):
        raise Forbidden(details={"missing_permissions": [permission]})


# --- locking helpers ------------------------------------------------------------------------------------
def lock_booking(
    db: Session,
    booking_id: uuid.UUID,
    *,
    facility_id: uuid.UUID | None = None,
    with_court: bool = False,
    extra_court_ids: Iterable[uuid.UUID] = (),
) -> Booking:
    """Lock (optionally) the booking's court(s) first, then the booking itself, re-reading it fresh."""
    stmt = select(Booking.court_id, Booking.facility_id).where(Booking.id == booking_id)
    if facility_id is not None:
        stmt = stmt.where(Booking.facility_id == facility_id)
    row = db.execute(stmt).one_or_none()
    if row is None:
        raise NotFound("Booking not found.", code="booking_not_found")
    extra = tuple(extra_court_ids)
    if with_court or extra:
        for court_id in sorted({row.court_id, *extra}, key=str):
            facilities.lock_court(db, row.facility_id, court_id)
    booking = db.scalar(
        select(Booking).where(Booking.id == booking_id).with_for_update().execution_options(populate_existing=True)
    )
    assert booking is not None
    if (with_court or extra) and booking.court_id != row.court_id:
        # Moved by a concurrent reschedule. Locking its new court now would take court-after-booking
        # (deadlock-prone), so fail cleanly and let the client retry.
        raise Conflict("This booking was just changed by someone else. Please try again.", code="concurrent_update")
    return booking


def lock_sale_bookings(db: Session, sale_id: uuid.UUID) -> list[Booking]:
    """Courts → bookings for a sale (fresh rows). Webhook processing calls this before locking sale/payment."""
    rows = db.execute(select(Booking.court_id, Booking.facility_id).where(Booking.sale_id == sale_id)).all()
    locked = {(r.court_id, r.facility_id) for r in rows}
    for court_id, facility_id in sorted(locked, key=lambda r: str(r[0])):
        facilities.lock_court(db, facility_id, court_id)
    bookings = commerce.lock_sale_bookings_rows(db, sale_id)
    if any((b.court_id, b.facility_id) not in locked for b in bookings):
        raise Conflict("A booking on this sale was just changed. Please try again.", code="concurrent_update")
    return bookings


def _sale_for(db: Session, booking: Booking, facility: Facility, actor: Actor, channel: str) -> Sale:
    if booking.sale_id is not None:
        return commerce.lock_sale(db, booking.sale_id)
    court = facilities.get_court(db, facility.id, booking.court_id)
    return commerce.create_sale_for_booking(
        db,
        booking,
        channel=channel,
        actor=actor,
        policy=get_booking_policy(db, facility.id),
        court_name=court.name,
        tz=zone(facility.timezone),
    )


def _notify_confirmed(db: Session, booking: Booking) -> None:
    """Dev: console adapter. Phase 7 moves this to a transactional outbox + Celery."""
    if booking.customer_id is None:
        return
    customer = db.get(Customer, booking.customer_id)
    if customer is not None:
        get_notifier().send_template(
            customer.phone_e164,
            "booking_confirmed",
            {"reference": booking.reference, "start_at": booking.start_at.isoformat()},
        )


# --- customer -------------------------------------------------------------------------------------------
def owned_booking(
    db: Session,
    principal: Principal,
    booking_id: uuid.UUID,
    *,
    facility: Facility,
    lock: bool = False,
) -> Booking:
    """A customer's own booking in the request's facility (policies always come from the booking's venue)."""
    if lock:
        booking = lock_booking(db, booking_id, facility_id=facility.id)
    else:
        booking = engine.get_booking(db, booking_id, facility_id=facility.id)
    if booking.customer_id != principal.id:  # don't reveal other customers' bookings exist
        raise NotFound("Booking not found.", code="booking_not_found")
    return booking


def customer_booking(
    db: Session,
    facility: Facility,
    principal: Principal,
    *,
    court_id: uuid.UUID,
    start_at: datetime,
    duration_minutes: int,
    source: str,
    qr_code: str | None = None,
    customer_note: str | None = None,
) -> CheckoutStart:
    if not get_settings().online_booking_enabled:
        raise Conflict(
            "Online booking opens soon. Please call or visit reception to book.", code="online_booking_disabled"
        )
    customer = db.get(Customer, principal.id)
    if customer is None:
        raise Unauthorized(code="session_invalid")
    qr_id = None
    if qr_code:
        qr = qr_service.find_active(db, qr_code)
        if qr is not None and qr.facility_id == facility.id and qr.court_id in (None, court_id):
            qr_id, source = qr.id, "qr"
    booking = engine.create_booking(
        db,
        facility,
        court_id=court_id,
        start_at=start_at,
        duration_minutes=duration_minutes,
        audience="customer",
        actor=principal.actor,
        source=source,
        status="held",
        customer=customer,
        customer_note=customer_note,
        qr_code_id=qr_id,
    )
    sale = _sale_for(db, booking, facility, principal.actor, booking.source)
    if booking.total_paise == 0:
        engine.transition(db, booking, "confirmed", principal.actor, reason="no_charge")
        return CheckoutStart(booking, None, None)
    payment, order = commerce.start_online_payment(db, sale, actor=principal.actor)
    return CheckoutStart(booking, payment, order)


def retry_customer_payment(
    db: Session, facility: Facility, principal: Principal, booking_id: uuid.UUID
) -> CheckoutStart:
    booking = owned_booking(db, principal, booking_id, facility=facility, lock=True)
    if booking.status != "held" or (booking.hold_expires_at and booking.hold_expires_at <= clock.now()):
        raise Conflict("This hold has expired. Please book again.", code="hold_expired")
    sale = _sale_for(db, booking, facility, principal.actor, booking.source)
    payment, order = commerce.start_online_payment(db, sale, actor=principal.actor)
    return CheckoutStart(booking, payment, order)


def cancel_by_customer(
    db: Session, facility: Facility, principal: Principal, booking_id: uuid.UUID, reason: str | None
) -> Booking:
    booking = owned_booking(db, principal, booking_id, facility=facility, lock=True)
    policy = get_booking_policy(db, booking.facility_id)
    now = clock.now()
    engine.assert_customer_can_change(booking, policy, now=now, action="cancel")
    percent = engine.cancellation_refund_percent(booking, policy, now=now)  # before the status changes
    engine.cancel(db, booking, principal.actor, reason=reason or "customer_cancelled")
    if booking.sale_id is not None:
        sale = commerce.lock_sale(db, booking.sale_id)
        commerce.cancel_open_payments(db, sale)
        amount = percent_of(commerce.balances(sale).net_paid, percent)
        if amount > 0:
            commerce.refund_sale(db, sale, amount, reason=f"customer_cancellation ({percent}%)", actor=principal.actor)
        else:
            commerce.recompute_sale(db, sale)
    return booking


# --- staff ----------------------------------------------------------------------------------------------
def staff_booking(
    db: Session,
    facility: Facility,
    principal: Principal,
    *,
    court_id: uuid.UUID,
    start_at: datetime,
    duration_minutes: int,
    source: str,
    customer_id: uuid.UUID | None = None,
    phone: str | None = None,
    name: str | None = None,
    payment_method: str | None = None,
    payment_amount_paise: int | None = None,
    payment_reference: str | None = None,
    price_override_paise: int | None = None,
    override: bool = False,
    notes: str | None = None,
) -> Booking:
    if price_override_paise is not None or override:
        _require(principal, "bookings.override")
    paying_now = payment_method not in (None, "pay_later")
    if paying_now:
        _require(principal, "payments.collect")
    customer = None
    if customer_id is not None:
        customer = customers.get_customer(db, customer_id)
    elif phone:
        customer, _ = customers.get_or_create_by_phone(
            db, customers.normalize_phone(phone), full_name=name, source="reception"
        )
    booking = engine.create_booking(
        db,
        facility,
        court_id=court_id,
        start_at=start_at,
        duration_minutes=duration_minutes,
        audience="staff",
        actor=principal.actor,
        source=source,
        status="confirmed",
        customer=customer,
        guest_name=None if customer else name,
        override=override,
        price_override_paise=price_override_paise,
        notes=notes,
    )
    sale = _sale_for(db, booking, facility, principal.actor, source)
    if paying_now and booking.total_paise > 0:
        commerce.record_counter_payment(
            db,
            sale,
            method=payment_method or "cash",
            actor=principal.actor,
            amount_paise=payment_amount_paise,
            reference=payment_reference,
        )
    return booking


def collect_payment(
    db: Session,
    facility: Facility,
    principal: Principal,
    booking_id: uuid.UUID,
    *,
    method: str,
    amount_paise: int | None,
    reference: str | None,
    idempotency_key: str | None = None,
) -> Booking:
    # Court first: a held booking may need to (re)occupy its slot once paid.
    booking = lock_booking(db, booking_id, facility_id=facility.id, with_court=True)
    if booking.status in ("cancelled", "expired", "no_show"):
        raise Conflict(f"Cannot take payment for a {booking.status} booking.", code="invalid_state_transition")
    sale = _sale_for(db, booking, facility, principal.actor, booking.source)
    lapsed = booking.status == "held" and booking.hold_expires_at is not None and booking.hold_expires_at <= clock.now()
    if lapsed and amount_paise is not None and amount_paise < commerce.balances(sale).balance_due:
        # A part-payment can't re-secure a lapsed hold, and would leave money on a booking nobody honours.
        raise Conflict("This hold has lapsed. Take the full amount or create a new booking.", code="hold_expired")
    commerce.record_counter_payment(
        db,
        sale,
        method=method,
        actor=principal.actor,
        amount_paise=amount_paise,
        reference=reference,
        idempotency_key=idempotency_key,
    )
    if booking.status == "held" and commerce.balances(sale).balance_due == 0:
        commerce.cancel_open_payments(db, sale)
        commerce.recompute_sale(db, sale)
        if not engine.reoccupy_after_payment(db, booking, principal.actor, reason="paid_at_counter"):
            # Raising rolls the whole request back: no money is recorded for a slot that can't be honoured.
            raise Conflict(
                "This hold has lapsed and the slot is no longer available. Create a new booking.",
                code="hold_expired",
            )
    return booking


def cancel_by_staff(
    db: Session,
    facility: Facility,
    principal: Principal,
    booking_id: uuid.UUID,
    *,
    reason: str,
    refund_mode: RefundMode,
    refund_amount_paise: int | None = None,
) -> Booking:
    booking = lock_booking(db, booking_id, facility_id=facility.id)
    policy = get_booking_policy(db, facility.id)
    sale = commerce.lock_sale(db, booking.sale_id) if booking.sale_id else None
    net = commerce.balances(sale).net_paid if sale else 0
    policy_percent = engine.cancellation_refund_percent(booking, policy, now=clock.now())
    amount = {
        "none": 0,
        "full": net,
        "policy": percent_of(net, policy_percent),
        "custom": min(max(refund_amount_paise or 0, 0), net),
    }[refund_mode]
    if amount > 0:
        _require(principal, "payments.refund")  # checked before any change → atomic
    engine.cancel(db, booking, principal.actor, reason=reason)
    if sale is not None:
        commerce.cancel_open_payments(db, sale)
        if amount > 0:
            commerce.refund_sale(db, sale, amount, reason=f"staff_cancellation: {reason}"[:200], actor=principal.actor)
        else:
            commerce.recompute_sale(db, sale)
    return booking


def reschedule_booking(
    db: Session,
    facility: Facility,
    principal: Principal,
    booking_id: uuid.UUID,
    *,
    court_id: uuid.UUID | None,
    start_at: datetime,
    duration_minutes: int | None,
    audience: engine.Audience,
    override: bool = False,
    price_override_paise: int | None = None,
) -> Booking:
    if override or price_override_paise is not None:
        _require(principal, "bookings.override")
    booking = lock_booking(
        db, booking_id, facility_id=facility.id, with_court=True, extra_court_ids=[court_id] if court_id else []
    )
    if audience == "customer" and booking.customer_id != principal.id:
        raise NotFound("Booking not found.", code="booking_not_found")
    old_total, new_total = engine.reschedule(
        db,
        facility,
        booking,
        court_id=court_id or booking.court_id,
        start_at=start_at,
        duration_minutes=duration_minutes or booking.duration_minutes,
        actor=principal.actor,
        audience=audience,
        override=override,
        price_override_paise=price_override_paise if audience == "staff" else None,
    )
    if booking.sale_id is not None and new_total != old_total:
        sale = commerce.lock_sale(db, booking.sale_id)
        if booking.status == "held":
            commerce.cancel_open_payments(db, sale)  # amount changed → checkout must restart
        commerce.add_booking_adjustment(
            db,
            sale,
            booking,
            new_total - old_total,
            policy=get_booking_policy(db, facility.id),
            reason=f"Reschedule adjustment ({booking.reference})",
        )
    return booking


def parse_scan(payload: str) -> str:
    match = _BOOKING_URL_RE.search(payload)
    return match.group(1) if match else payload.strip()


def check_in_booking(
    db: Session,
    facility: Facility,
    principal: Principal,
    *,
    booking_id: uuid.UUID | None = None,
    scan_payload: str | None = None,
    override: bool = False,
) -> Booking:
    if override:
        _require(principal, "bookings.override")
    if booking_id is None:
        booking_id = engine.find_by_reference(db, facility.id, parse_scan(scan_payload or "")).id
    booking = lock_booking(db, booking_id, facility_id=facility.id)
    engine.check_in(db, booking, principal.actor, policy=get_booking_policy(db, facility.id), override=override)
    return booking


# --- provider callback ----------------------------------------------------------------------------------
def on_payment_captured(db: Session, sale: Sale, payment: Payment, bookings: list[Booking]) -> None:
    """After ``payment`` was captured on ``sale``. ``bookings`` were locked court-first by the caller."""
    for booking in bookings:
        if booking.status in ("held", "expired"):
            if commerce.balances(sale).balance_due > 0:
                live = booking.status == "held" and (
                    booking.hold_expires_at is None or booking.hold_expires_at > clock.now()
                )
                if live:
                    continue  # partially paid live hold: the balance can still arrive
                # Partial money on a hold nobody will honour: return it rather than strand it.
                if booking.status == "held":
                    engine.transition(db, booking, "expired", SYSTEM_ACTOR, reason="hold_lapsed_partly_paid")
                commerce.refund_sale(
                    db, sale, payment.amount_paise, reason="partial_payment_on_lapsed_hold", actor=SYSTEM_ACTOR
                )
                continue
            if engine.reoccupy_after_payment(db, booking, PROVIDER_ACTOR, reason="payment_captured"):
                _notify_confirmed(db, booking)
            else:
                commerce.refund_sale(
                    db, sale, commerce.balances(sale).net_paid, reason="slot_no_longer_available", actor=SYSTEM_ACTOR
                )
                audit(
                    db,
                    action="booking.late_payment_refunded",
                    entity_type="booking",
                    entity_id=booking.id,
                    actor=SYSTEM_ACTOR,
                    facility_id=booking.facility_id,
                    details={"reference": booking.reference},
                )
        elif booking.status in ("cancelled", "no_show"):
            # Refund only the money that just arrived; earlier decisions (e.g. a no-refund cancellation) stand.
            commerce.refund_sale(
                db, sale, payment.amount_paise, reason="captured_after_cancellation", actor=SYSTEM_ACTOR
            )
    leftover = commerce.balances(sale).refund_due
    if leftover > 0:  # e.g. an abandoned checkout captured after a retry succeeded
        commerce.refund_sale(db, sale, leftover, reason="overpayment", actor=SYSTEM_ACTOR)

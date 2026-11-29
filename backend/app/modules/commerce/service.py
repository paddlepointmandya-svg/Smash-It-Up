"""Sales, payments, refunds and provider webhooks. Functions flush; entrypoints commit.

Never trust the client: a sale is paid only when a captured payment exists — counter payments recorded
by an authorised cashier, or online payments confirmed by a *verified* provider event.
"""

from __future__ import annotations

import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from zoneinfo import ZoneInfo

from sqlalchemy import exists, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core import clock
from app.core.errors import AppError, Conflict, NotFound, RuleViolation
from app.core.money import gst_inclusive_portion
from app.modules.audit.service import PROVIDER_ACTOR, Actor
from app.modules.audit.service import record as audit
from app.modules.bookings.models import Booking
from app.modules.commerce.models import Payment, PaymentEvent, Refund, Sale, SaleItem
from app.modules.commerce.providers import PaymentProvider, ProviderEvent, ProviderOrder, get_provider
from app.modules.facilities.policy import BookingPolicy

COUNTER_METHODS = ("cash", "upi", "card", "bank_transfer", "other")
# Error codes that mean "retry the whole transaction", never "reject this provider event".
TRANSIENT_CODES = frozenset({"concurrent_update"})
OPEN_PAYMENT_STATUSES = ("created", "pending")


# --- sales ----------------------------------------------------------------------------------------------
def next_sale_number(db: Session) -> str:
    return f"S-{db.scalar(select(func.nextval('sales_number_seq'))):06d}"


def lock_sale(db: Session, sale_id: uuid.UUID) -> Sale:
    """Lock and re-read the sale (``populate_existing``: an identity-map copy may predate the lock)."""
    sale = db.scalar(select(Sale).where(Sale.id == sale_id).with_for_update().execution_options(populate_existing=True))
    assert sale is not None
    return sale


def create_sale_for_booking(
    db: Session, booking: Booking, *, channel: str, actor: Actor, policy: BookingPolicy, court_name: str, tz: ZoneInfo
) -> Sale:
    sale = Sale(
        id=uuid.uuid4(),
        facility_id=booking.facility_id,
        number=next_sale_number(db),
        customer_id=booking.customer_id,
        channel=channel,
        status="open",
        created_by_user_id=actor.id if actor.type == "user" else None,
    )
    db.add(sale)
    db.flush()
    start, end = booking.start_at.astimezone(tz), booking.end_at.astimezone(tz)
    db.add(
        SaleItem(
            sale_id=sale.id,
            kind="court_booking",
            booking_id=booking.id,
            description=f"{court_name} · {start:%a %d %b %H:%M}–{end:%H:%M}",
            quantity=1,
            unit_price_paise=booking.price_paise,
            discount_paise=booking.discount_paise,
            line_total_paise=booking.total_paise,
            tax_rate_bps=policy.gst_rate_bps,
            tax_paise=gst_inclusive_portion(booking.total_paise, policy.gst_rate_bps),
        )
    )
    booking.sale_id = sale.id
    db.flush()
    recompute_sale(db, sale)
    return sale


def add_booking_adjustment(
    db: Session, sale: Sale, booking: Booking, delta_paise: int, *, policy: BookingPolicy, reason: str
) -> None:
    if delta_paise == 0:
        return
    db.add(
        SaleItem(
            sale_id=sale.id,
            kind="booking_adjustment",
            booking_id=booking.id,
            description=reason[:200],
            quantity=1,
            unit_price_paise=delta_paise,
            discount_paise=0,
            line_total_paise=delta_paise,
            tax_rate_bps=policy.gst_rate_bps,
            tax_paise=(1 if delta_paise > 0 else -1) * gst_inclusive_portion(abs(delta_paise), policy.gst_rate_bps),
        )
    )
    db.flush()
    recompute_sale(db, sale)


@dataclass(frozen=True)
class Balances:
    net_paid: int  # captured − refunded − refunds still pending: the money the business keeps
    pending_refund: int  # recorded but not yet handed back (counter refunds awaiting settlement)
    balance_due: int
    refund_due: int  # over-payment not yet covered by any refund


def balances(sale: Sale) -> Balances:
    pending = sale.refund_pending_paise or 0
    net = sale.paid_paise - sale.refunded_paise - pending
    return Balances(
        net_paid=net,
        pending_refund=pending,
        balance_due=max(0, sale.total_paise - net),
        refund_due=max(0, net - sale.total_paise),
    )


def lock_sale_bookings_rows(db: Session, sale_id: uuid.UUID) -> list[Booking]:
    """Lock a sale's bookings (fresh) *before* the sale itself — lock order booking → sale → payment → refund.

    ``recompute_sale`` writes ``bookings.payment_status``; taking the booking locks first keeps refund and
    webhook paths from acquiring sale → booking (deadlock-prone against court → booking → sale writers).
    """
    return list(
        db.scalars(
            select(Booking)
            .where(Booking.sale_id == sale_id)
            .order_by(Booking.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    )


def recompute_sale(db: Session, sale: Sale) -> None:
    """Derive totals and status from items/payments/refunds, and mirror payment status onto bookings."""
    totals = db.execute(
        select(
            func.coalesce(func.sum(SaleItem.unit_price_paise * SaleItem.quantity), 0),
            func.coalesce(func.sum(SaleItem.discount_paise), 0),
            func.coalesce(func.sum(SaleItem.line_total_paise), 0),
            func.coalesce(func.sum(SaleItem.tax_paise), 0),
        ).where(SaleItem.sale_id == sale.id)
    ).one()
    sale.subtotal_paise, sale.discount_paise, sale.total_paise, sale.tax_paise = (int(v) for v in totals)
    sale.paid_paise = int(
        db.scalar(
            select(func.coalesce(func.sum(Payment.amount_paise), 0)).where(
                Payment.sale_id == sale.id, Payment.status == "captured"
            )
        )
        or 0
    )
    refund_totals = dict(
        db.execute(
            select(Refund.status, func.coalesce(func.sum(Refund.amount_paise), 0))
            .where(Refund.sale_id == sale.id, Refund.status.in_(("pending", "processed")))
            .group_by(Refund.status)
        ).all()
    )
    sale.refunded_paise = int(refund_totals.get("processed", 0))
    sale.refund_pending_paise = int(refund_totals.get("pending", 0))
    net = sale.paid_paise - sale.refunded_paise - sale.refund_pending_paise
    # Precedence: money still to hand back is the headline (staff must act); then "paid" whenever the kept
    # money covers the total (a move to a cheaper slot with the difference refunded is still fully paid).
    # Check-in never reads these labels — it checks the balance (bookings.service.check_in).
    if sale.voided_at is not None:
        status = "void"
    elif sale.refund_pending_paise > 0:
        status = "refund_pending"
    elif net >= sale.total_paise and (net > 0 or sale.total_paise == 0):
        status = "paid"
    elif sale.refunded_paise > 0 and net <= 0:
        status = "refunded"
    elif sale.refunded_paise > 0:
        status = "partially_refunded"
    elif net > 0:
        status = "partially_paid"
    else:
        status = "open"
    sale.status = status
    pending_online = bool(
        db.scalar(select(exists().where(Payment.sale_id == sale.id, Payment.status.in_(OPEN_PAYMENT_STATUSES))))
    )
    booking_status = {
        "paid": "paid",
        "partially_paid": "partially_paid",
        "refund_pending": "refund_pending",
        "refunded": "refunded",
        "partially_refunded": "partially_refunded",
        "void": "unpaid",
        "open": "pending" if pending_online else "unpaid",
    }[status]
    if sale.total_paise == 0 and sale.paid_paise == 0:
        booking_status = "waived"
    for booking in db.scalars(select(Booking).where(Booking.sale_id == sale.id)):
        booking.payment_status = booking_status
    db.flush()


# --- payments -------------------------------------------------------------------------------------------
def cancel_open_payments(db: Session, sale: Sale) -> None:
    for payment in db.scalars(
        select(Payment).where(Payment.sale_id == sale.id, Payment.status.in_(OPEN_PAYMENT_STATUSES))
    ):
        payment.status = "cancelled"
    db.flush()


def start_online_payment(
    db: Session, sale: Sale, *, actor: Actor, provider: PaymentProvider | None = None
) -> tuple[Payment, ProviderOrder]:
    provider = provider or get_provider()
    due = balances(sale).balance_due
    if due <= 0:
        raise Conflict("Nothing left to pay.", code="nothing_to_pay")
    cancel_open_payments(db, sale)
    payment = Payment(
        id=uuid.uuid4(),
        sale_id=sale.id,
        facility_id=sale.facility_id,
        provider=provider.name,
        method="online",
        status="created",
        amount_paise=due,
        currency="INR",
    )
    db.add(payment)
    db.flush()
    order = provider.create_order(
        amount_paise=due, currency="INR", receipt=str(payment.id), notes={"sale": sale.number}
    )
    payment.provider_order_id = order.order_id
    payment.status = "pending"
    payment.metadata_json = {"checkout": order.checkout}
    db.flush()
    recompute_sale(db, sale)
    audit(
        db,
        action="payment.started",
        entity_type="payment",
        entity_id=payment.id,
        actor=actor,
        facility_id=sale.facility_id,
        details={"sale": sale.number, "amount_paise": due, "provider": provider.name},
    )
    return payment, order


def record_counter_payment(
    db: Session,
    sale: Sale,
    *,
    method: str,
    actor: Actor,
    amount_paise: int | None = None,
    reference: str | None = None,
    idempotency_key: str | None = None,
) -> Payment:
    if method not in COUNTER_METHODS:
        raise RuleViolation("Unsupported payment method.", code="validation_error")
    due = balances(sale).balance_due
    amount = due if amount_paise is None else amount_paise
    if amount <= 0 or due <= 0:
        raise Conflict("Nothing to collect on this sale.", code="nothing_to_pay")
    if amount > due:
        raise RuleViolation("Amount exceeds the balance due.", code="overpayment", details={"balance_paise": due})
    payment = Payment(
        id=uuid.uuid4(),
        sale_id=sale.id,
        facility_id=sale.facility_id,
        provider="manual",
        method=method,
        status="captured",
        amount_paise=amount,
        currency="INR",
        reference=reference,
        captured_at=clock.now(),
        collected_by_user_id=actor.id if actor.type == "user" else None,
        idempotency_key=idempotency_key,
    )
    db.add(payment)
    db.flush()
    recompute_sale(db, sale)
    audit(
        db,
        action="payment.collected",
        entity_type="payment",
        entity_id=payment.id,
        actor=actor,
        facility_id=sale.facility_id,
        details={"sale": sale.number, "method": method, "amount_paise": amount},
    )
    return payment


def refund_sale(db: Session, sale: Sale, amount_paise: int, *, reason: str, actor: Actor) -> list[Refund]:
    """Refund up to ``amount_paise`` across captured payments (newest first).

    Gateway payments are refunded through the provider. Counter (manual) payments create a *pending* refund
    that reception settles when the cash/UPI actually goes back (``settle_refund``) — the books never claim
    money was returned before it was. Caller holds the sale lock (bookings locked before it).
    """
    if amount_paise <= 0:
        return []
    pending = int(
        db.scalar(
            select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                Refund.sale_id == sale.id, Refund.status == "pending"
            )
        )
        or 0
    )
    remaining = min(amount_paise, sale.paid_paise - sale.refunded_paise - pending)
    created: list[Refund] = []
    now = clock.now()
    payments = db.scalars(
        select(Payment)
        .where(Payment.sale_id == sale.id, Payment.status == "captured")
        .order_by(Payment.captured_at.desc())
        .with_for_update()
    )
    for payment in payments:
        if remaining <= 0:
            break
        already = int(
            db.scalar(
                select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                    Refund.payment_id == payment.id, Refund.status.in_(("pending", "processed"))
                )
            )
            or 0
        )
        take = min(payment.amount_paise - already, remaining)
        if take <= 0:
            continue
        refund = Refund(
            id=uuid.uuid4(),
            payment_id=payment.id,
            sale_id=sale.id,
            amount_paise=take,
            status="pending",
            reason=reason[:200],
            created_by_type=actor.type,
            created_by_id=actor.id,
            created_at=now,
        )
        if payment.provider != "manual":
            # NOTE(Phase 4): this provider call runs inside the DB transaction; with a real gateway it moves to
            # a transactional outbox so a rollback can never leave a refund issued but unrecorded.
            result = get_provider(payment.provider).refund(
                provider_payment_id=payment.provider_payment_id or "",
                amount_paise=take,
                notes={"sale": sale.number, "reason": reason[:60]},
            )
            refund.provider_refund_id = result.refund_id
            refund.method = "provider"
            if result.status == "processed":
                refund.status, refund.processed_at = "processed", now
        db.add(refund)
        created.append(refund)
        remaining -= take
    db.flush()
    recompute_sale(db, sale)
    if created:
        audit(
            db,
            action="refund.created",
            entity_type="sale",
            entity_id=sale.id,
            actor=actor,
            facility_id=sale.facility_id,
            details={"sale": sale.number, "reason": reason, "amount_paise": sum(r.amount_paise for r in created)},
        )
    return created


def settle_refund(
    db: Session, facility_id: uuid.UUID, refund_id: uuid.UUID, *, method: str, reference: str | None, actor: Actor
) -> Refund:
    """Reception hands a pending counter refund back (cash/UPI/…) and records how.

    Lock order: booking(s) → sale → refund.
    """
    if method not in COUNTER_METHODS:
        raise RuleViolation("Unsupported refund method.", code="validation_error")
    sale_id = db.scalar(
        select(Refund.sale_id)
        .join(Sale, Sale.id == Refund.sale_id)
        .where(Refund.id == refund_id, Sale.facility_id == facility_id)
    )
    if sale_id is None:
        raise NotFound("Refund not found.", code="refund_not_found")
    lock_sale_bookings_rows(db, sale_id)
    sale = lock_sale(db, sale_id)
    refund = db.scalar(
        select(Refund).where(Refund.id == refund_id).with_for_update().execution_options(populate_existing=True)
    )
    assert refund is not None
    payment = db.get(Payment, refund.payment_id)
    if refund.status != "pending" or payment is None or payment.provider != "manual":
        raise Conflict(
            "This refund cannot be settled at the counter.",
            code="refund_not_settleable",
            details={"status": refund.status, "provider": payment.provider if payment else None},
        )
    refund.status, refund.processed_at = "processed", clock.now()
    refund.method, refund.reference = method, reference
    refund.processed_by_user_id = actor.id if actor.type == "user" else None
    db.flush()
    recompute_sale(db, sale)
    audit(
        db,
        action="refund.settled",
        entity_type="refund",
        entity_id=refund.id,
        actor=actor,
        facility_id=sale.facility_id,
        details={"sale": sale.number, "amount_paise": refund.amount_paise, "method": method},
    )
    return refund


def list_refunds(
    db: Session, facility_id: uuid.UUID, *, status: str = "pending", limit: int = 100
) -> list[tuple[Refund, Payment, Sale]]:
    rows = db.execute(
        select(Refund, Payment, Sale)
        .join(Payment, Payment.id == Refund.payment_id)
        .join(Sale, Sale.id == Refund.sale_id)
        .where(Sale.facility_id == facility_id, Refund.status == status)
        .order_by(Refund.created_at.desc())
        .limit(limit)
    ).all()
    return [(r, p, s) for r, p, s in rows]


# --- webhooks -------------------------------------------------------------------------------------------
@dataclass(frozen=True)
class WebhookResult:
    status: str  # processed | duplicate | rejected | ignored
    detail: str | None = None


def handle_webhook(db: Session, provider_name: str, raw_body: bytes, headers: Mapping[str, str]) -> WebhookResult:
    provider = get_provider(provider_name)
    if not provider.verify_webhook(raw_body, headers):
        raise AppError("Invalid webhook signature.", code="invalid_signature", status_code=400)
    event = provider.parse_event(raw_body)
    now = clock.now()
    inserted = db.scalar(
        insert(PaymentEvent)
        .values(
            id=uuid.uuid4(),
            provider=provider.name,
            event_id=event.event_id,
            event_type=event.type,
            payload=event.raw,
            received_at=now,
        )
        .on_conflict_do_nothing(constraint="uq_payment_events_provider_event")
        .returning(PaymentEvent.id)
    )
    row = db.scalar(
        select(PaymentEvent)
        .where(PaymentEvent.provider == provider.name, PaymentEvent.event_id == event.event_id)
        .with_for_update()
    )
    assert row is not None
    if inserted is None and row.processed_at is not None:
        return WebhookResult("duplicate")
    try:
        with db.begin_nested():
            detail = _apply_event(db, provider, event, now)
        row.processed_at, row.processing_error = now, None
        return WebhookResult("processed" if detail != "ignored" else "ignored", detail)
    except AppError as exc:
        if exc.code in TRANSIENT_CODES:
            raise  # the caller rolls back and retries; the event stays unprocessed
        row.processed_at, row.processing_error = now, f"{exc.code}: {exc.message}"[:200]
        audit(
            db,
            action="payment.webhook_rejected",
            entity_type="payment_event",
            entity_id=row.id,
            actor=PROVIDER_ACTOR,
            details={"code": exc.code, "event_type": event.type},
        )
        return WebhookResult("rejected", exc.code)


def _apply_event(db: Session, provider: PaymentProvider, event: ProviderEvent, now: datetime) -> str:
    if event.type in ("payment.captured", "payment.failed"):
        ref = db.execute(
            select(Payment.id, Payment.sale_id).where(
                Payment.provider == provider.name, Payment.provider_order_id == event.order_id
            )
        ).one_or_none()
        if ref is None:
            raise AppError("Unknown order.", code="unknown_order")
        from app.modules.bookings.workflows import lock_sale_bookings, on_payment_captured  # late import: no cycle

        # Global lock order: court(s) → booking(s) → sale → payment (ADR-019).
        bookings = lock_sale_bookings(db, ref.sale_id)
        sale = lock_sale(db, ref.sale_id)
        payment = db.scalar(
            select(Payment).where(Payment.id == ref.id).with_for_update().execution_options(populate_existing=True)
        )
        assert payment is not None
        if event.type == "payment.failed":
            if payment.status in OPEN_PAYMENT_STATUSES:
                payment.status, payment.failure_reason = "failed", "provider_reported_failure"
                db.flush()
                recompute_sale(db, sale)
            return "failed"
        if payment.status == "captured":
            return "already_captured"
        if event.amount_paise != payment.amount_paise or (event.currency or "INR") != payment.currency:
            raise AppError(
                "Captured amount does not match the order.",
                code="amount_mismatch",
                details={"expected": payment.amount_paise, "got": event.amount_paise},
            )
        # Capture even if we had cancelled this attempt: the customer's money moved; excess is refunded below.
        payment.status, payment.provider_payment_id, payment.captured_at = "captured", event.payment_id, now
        db.flush()
        recompute_sale(db, sale)
        audit(
            db,
            action="payment.captured",
            entity_type="payment",
            entity_id=payment.id,
            actor=PROVIDER_ACTOR,
            facility_id=sale.facility_id,
            details={"sale": sale.number, "amount_paise": payment.amount_paise},
        )
        on_payment_captured(db, sale, payment, bookings)
        return "captured"
    if event.type == "refund.processed" and event.refund_id:
        sale_id = db.scalar(select(Refund.sale_id).where(Refund.provider_refund_id == event.refund_id))
        if sale_id is None:
            return "ignored"
        lock_sale_bookings_rows(db, sale_id)
        sale = lock_sale(db, sale_id)
        refund = db.scalar(
            select(Refund)
            .where(Refund.provider_refund_id == event.refund_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if refund is not None and refund.status != "processed":
            refund.status, refund.processed_at = "processed", now
            db.flush()
            recompute_sale(db, sale)
        return "refund_processed"
    return "ignored"

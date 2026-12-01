"""Finance reporting: money in (from payments), money out (expenses), what is still owed, and the day close.

Reporting is cash-basis on purpose: the owner asks "how much came in and what did we spend", so a payment
counts on the day it was captured, a refund on the day it was handed back, an expense on the day it was paid.
What was *sold* in the period is reported separately, from sale lines, so the two can be compared.
Functions flush; entrypoints commit.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta

from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.errors import Conflict, NotFound, RuleViolation
from app.core.timeutil import local_day_bounds_utc, zone
from app.modules.audit.service import Actor
from app.modules.audit.service import record as audit
from app.modules.bookings.models import Booking
from app.modules.commerce.models import Payment, Refund, Sale, SaleItem
from app.modules.customers.models import Customer
from app.modules.facilities.models import Facility
from app.modules.finance.models import EXPENSE_CATEGORIES, EXPENSE_METHODS, DayClose, Expense
from app.modules.inventory.models import Rental

MAX_RANGE_DAYS = 400

# Sale-line kinds grouped the way the owner thinks about the business.
STREAMS: dict[str, tuple[str, ...]] = {
    "courts": ("court_booking", "booking_adjustment"),
    "shop": ("product",),
    "rentals": ("rental",),
    "other": ("membership", "fee"),
    "discounts": ("discount",),
}
_STREAM_OF = {kind: stream for stream, kinds in STREAMS.items() for kind in kinds}


@dataclass
class Summary:
    start: date
    end: date
    money_in_paise: int = 0
    money_in_by_method: dict[str, int] = field(default_factory=dict)
    refunds_out_paise: int = 0
    refunds_out_by_method: dict[str, int] = field(default_factory=dict)
    refunds_pending_paise: int = 0
    expenses_paise: int = 0
    expenses_by_category: dict[str, int] = field(default_factory=dict)
    sold_paise: int = 0
    sold_by_stream: dict[str, int] = field(default_factory=dict)
    net_paise: int = 0
    bookings_count: int = 0


def _bounds(facility: Facility, start: date, end: date) -> tuple[datetime, datetime]:
    if end < start:
        raise RuleViolation("The end date is before the start date.", code="validation_error")
    if (end - start).days > MAX_RANGE_DAYS:
        raise RuleViolation(f"Pick a range of {MAX_RANGE_DAYS} days or less.", code="validation_error")
    tz = zone(facility.timezone)
    return local_day_bounds_utc(start, tz)[0], local_day_bounds_utc(end, tz)[1]


def _sum_by(db: Session, stmt: Select) -> tuple[dict[str, int], int]:
    rows = {str(k): int(v or 0) for k, v in db.execute(stmt).all()}
    return rows, sum(rows.values())


def summary(db: Session, facility: Facility, start: date, end: date) -> Summary:
    lo, hi = _bounds(facility, start, end)
    out = Summary(start=start, end=end)

    out.money_in_by_method, out.money_in_paise = _sum_by(
        db,
        select(Payment.method, func.sum(Payment.amount_paise))
        .where(
            Payment.facility_id == facility.id,
            Payment.status == "captured",
            Payment.captured_at >= lo,
            Payment.captured_at < hi,
        )
        .group_by(Payment.method),
    )
    # Group on the raw column (a coalesce in GROUP BY doesn't match the parameterised SELECT in PostgreSQL).
    for method, amount in db.execute(
        select(Refund.method, func.sum(Refund.amount_paise))
        .join(Sale, Sale.id == Refund.sale_id)
        .where(
            Sale.facility_id == facility.id,
            Refund.status == "processed",
            Refund.processed_at >= lo,
            Refund.processed_at < hi,
        )
        .group_by(Refund.method)
    ).all():
        key = method or "other"
        out.refunds_out_by_method[key] = out.refunds_out_by_method.get(key, 0) + int(amount or 0)
    out.refunds_out_paise = sum(out.refunds_out_by_method.values())
    # Money the venue has agreed to give back but hasn't handed over yet (counter refunds awaiting the desk).
    out.refunds_pending_paise = int(
        db.scalar(select(func.coalesce(func.sum(Sale.refund_pending_paise), 0)).where(Sale.facility_id == facility.id))
        or 0
    )
    out.expenses_by_category, out.expenses_paise = _sum_by(
        db,
        select(Expense.category, func.sum(Expense.amount_paise))
        .where(
            Expense.facility_id == facility.id,
            Expense.voided_at.is_(None),
            Expense.spent_on >= start,
            Expense.spent_on <= end,
        )
        .group_by(Expense.category),
    )

    by_kind, _ = _sum_by(
        db,
        select(SaleItem.kind, func.sum(SaleItem.line_total_paise))
        .join(Sale, Sale.id == SaleItem.sale_id)
        .where(Sale.facility_id == facility.id, Sale.status != "void", Sale.created_at >= lo, Sale.created_at < hi)
        .group_by(SaleItem.kind),
    )
    for kind, amount in by_kind.items():
        stream = _STREAM_OF.get(kind, "other")
        out.sold_by_stream[stream] = out.sold_by_stream.get(stream, 0) + amount
    out.sold_paise = sum(out.sold_by_stream.values())

    out.bookings_count = int(
        db.scalar(
            select(func.count())
            .select_from(Booking)
            .where(
                Booking.facility_id == facility.id,
                Booking.status.in_(("confirmed", "checked_in", "completed")),
                Booking.start_at >= lo,
                Booking.start_at < hi,
            )
        )
        or 0
    )
    out.net_paise = out.money_in_paise - out.refunds_out_paise - out.expenses_paise
    return out


@dataclass
class OwedRow:
    sale_id: uuid.UUID
    number: str
    created_at: datetime
    channel: str
    customer_name: str | None
    customer_phone: str | None
    booking_reference: str | None
    total_paise: int
    paid_paise: int
    due_paise: int


def owed_to_us(db: Session, facility: Facility, limit: int = 200) -> list[OwedRow]:
    """Sales that are still short of their total — pay-later bookings and unpaid counter sales."""
    rows = db.execute(
        select(Sale, Customer.full_name, Customer.phone_e164, func.min(Booking.reference))
        .outerjoin(Customer, Customer.id == Sale.customer_id)
        .outerjoin(SaleItem, SaleItem.sale_id == Sale.id)
        .outerjoin(Booking, Booking.id == SaleItem.booking_id)
        .where(
            Sale.facility_id == facility.id,
            Sale.status.in_(("open", "partially_paid")),
            Sale.total_paise > Sale.paid_paise,
        )
        .group_by(Sale.id, Customer.full_name, Customer.phone_e164)
        .order_by(Sale.created_at)
        .limit(limit)
    ).all()
    return [
        OwedRow(
            sale_id=s.id,
            number=s.number,
            created_at=s.created_at,
            channel=s.channel,
            customer_name=name,
            customer_phone=phone,
            booking_reference=ref,
            total_paise=s.total_paise,
            paid_paise=s.paid_paise,
            due_paise=s.total_paise - s.paid_paise,
        )
        for s, name, phone, ref in rows
    ]


def deposits_held_paise(db: Session, facility: Facility) -> int:
    """Rental deposits the venue is holding: other people's money, not income."""
    return int(
        db.scalar(
            select(func.coalesce(func.sum(Rental.deposit_paise), 0)).where(
                Rental.facility_id == facility.id, Rental.deposit_status == "held"
            )
        )
        or 0
    )


@dataclass
class ExpectedCash:
    business_date: date
    opening_float_paise: int
    collected_paise: int
    refunded_paise: int
    expenses_paise: int
    expected_paise: int


def expected_cash(db: Session, facility: Facility, day: date, opening_float_paise: int = 0) -> ExpectedCash:
    """What the drawer should hold tonight: float + cash taken − cash refunded − cash paid out of the drawer."""
    lo, hi = _bounds(facility, day, day)
    collected = int(
        db.scalar(
            select(func.coalesce(func.sum(Payment.amount_paise), 0)).where(
                Payment.facility_id == facility.id,
                Payment.method == "cash",
                Payment.status == "captured",
                Payment.captured_at >= lo,
                Payment.captured_at < hi,
            )
        )
        or 0
    )
    refunded = int(
        db.scalar(
            select(func.coalesce(func.sum(Refund.amount_paise), 0))
            .join(Sale, Sale.id == Refund.sale_id)
            .where(
                Sale.facility_id == facility.id,
                Refund.method == "cash",
                Refund.status == "processed",
                Refund.processed_at >= lo,
                Refund.processed_at < hi,
            )
        )
        or 0
    )
    spent = int(
        db.scalar(
            select(func.coalesce(func.sum(Expense.amount_paise), 0)).where(
                Expense.facility_id == facility.id,
                Expense.method == "cash",
                Expense.from_drawer.is_(True),
                Expense.voided_at.is_(None),
                Expense.spent_on == day,
            )
        )
        or 0
    )
    return ExpectedCash(
        business_date=day,
        opening_float_paise=opening_float_paise,
        collected_paise=collected,
        refunded_paise=refunded,
        expenses_paise=spent,
        expected_paise=opening_float_paise + collected - refunded - spent,
    )


def get_close(db: Session, facility: Facility, day: date) -> DayClose | None:
    return db.scalar(select(DayClose).where(DayClose.facility_id == facility.id, DayClose.business_date == day))


def list_closes(db: Session, facility: Facility, limit: int = 30) -> list[DayClose]:
    return list(
        db.scalars(
            select(DayClose)
            .where(DayClose.facility_id == facility.id)
            .order_by(DayClose.business_date.desc())
            .limit(limit)
        )
    )


def close_day(
    db: Session,
    facility: Facility,
    day: date,
    *,
    counted_cash_paise: int,
    opening_float_paise: int,
    note: str | None,
    actor: Actor,
    user_id: uuid.UUID | None,
) -> DayClose:
    """Record tonight's cash count. One close per day; a wrong count is corrected with ``recount``."""
    today = clock.now().astimezone(zone(facility.timezone)).date()
    if day > today:
        raise RuleViolation("That day hasn't happened yet.", code="validation_error")
    if counted_cash_paise < 0 or opening_float_paise < 0:
        raise RuleViolation("Amounts can't be negative.", code="validation_error")
    if get_close(db, facility, day) is not None:
        raise Conflict("This day is already closed.", code="day_already_closed")
    expected = expected_cash(db, facility, day, opening_float_paise)
    difference = counted_cash_paise - expected.expected_paise
    note = (note or "").strip() or None
    if difference != 0 and note is None:
        raise RuleViolation("The count doesn't match — add a short note explaining it.", code="difference_needs_note")
    row = DayClose(
        facility_id=facility.id,
        business_date=day,
        opening_float_paise=opening_float_paise,
        expected_cash_paise=expected.expected_paise,
        counted_cash_paise=counted_cash_paise,
        difference_paise=difference,
        note=note,
        closed_by_user_id=user_id,
        closed_at=clock.now(),
    )
    db.add(row)
    db.flush()
    audit(
        db,
        action="day.closed",
        entity_type="day_close",
        entity_id=row.id,
        actor=actor,
        facility_id=facility.id,
        details={
            "business_date": day.isoformat(),
            "expected_paise": expected.expected_paise,
            "counted_paise": counted_cash_paise,
            "difference_paise": difference,
        },
    )
    return row


def recount(
    db: Session,
    facility: Facility,
    day: date,
    *,
    counted_cash_paise: int,
    note: str,
    actor: Actor,
    user_id: uuid.UUID | None,
) -> DayClose:
    """Owner correction of a close. The old figures stay in the audit log."""
    row = get_close(db, facility, day)
    if row is None:
        raise NotFound("That day isn't closed yet.", code="day_not_closed")
    if counted_cash_paise < 0:
        raise RuleViolation("Amounts can't be negative.", code="validation_error")
    note = note.strip()
    if not note:
        raise RuleViolation("Say why the count changed.", code="validation_error")
    before = {"counted_paise": row.counted_cash_paise, "difference_paise": row.difference_paise, "note": row.note}
    row.counted_cash_paise = counted_cash_paise
    row.difference_paise = counted_cash_paise - row.expected_cash_paise
    row.note = note
    row.closed_by_user_id = user_id
    row.closed_at = clock.now()
    db.flush()
    audit(
        db,
        action="day.recounted",
        entity_type="day_close",
        entity_id=row.id,
        actor=actor,
        facility_id=facility.id,
        details={"business_date": day.isoformat(), "before": before, "counted_paise": counted_cash_paise},
    )
    return row


def add_expense(
    db: Session,
    facility: Facility,
    *,
    spent_on: date,
    category: str,
    method: str,
    amount_paise: int,
    payee: str | None,
    note: str | None,
    reference: str | None,
    from_drawer: bool,
    actor: Actor,
    user_id: uuid.UUID | None,
) -> Expense:
    if category not in EXPENSE_CATEGORIES or method not in EXPENSE_METHODS:
        raise RuleViolation("Unknown category or payment method.", code="validation_error")
    if amount_paise <= 0:
        raise RuleViolation("Enter an amount.", code="validation_error")
    today = clock.now().astimezone(zone(facility.timezone)).date()
    if spent_on > today:
        raise RuleViolation("That date is in the future.", code="validation_error")
    if spent_on < today - timedelta(days=MAX_RANGE_DAYS):
        raise RuleViolation("That date is too far back.", code="validation_error")
    # A closed day's cash was already counted; a later cash entry would silently contradict it.
    from_drawer = from_drawer and method == "cash"
    close = get_close(db, facility, spent_on)
    if close is not None and from_drawer:
        raise Conflict(
            "That day's cash is already counted and closed. Record it on today's date instead.",
            code="day_already_closed",
        )
    row = Expense(
        facility_id=facility.id,
        spent_on=spent_on,
        category=category,
        method=method,
        amount_paise=amount_paise,
        payee=(payee or "").strip()[:120] or None,
        note=(note or "").strip()[:300] or None,
        reference=(reference or "").strip()[:100] or None,
        from_drawer=from_drawer,
        created_by_user_id=user_id,
    )
    db.add(row)
    db.flush()
    audit(
        db,
        action="expense.added",
        entity_type="expense",
        entity_id=row.id,
        actor=actor,
        facility_id=facility.id,
        details={
            "amount_paise": amount_paise,
            "category": category,
            "method": method,
            "spent_on": spent_on.isoformat(),
            "from_drawer": from_drawer,
        },
    )
    return row


def void_expense(
    db: Session, facility: Facility, expense_id: uuid.UUID, *, reason: str, actor: Actor, user_id: uuid.UUID | None
) -> Expense:
    row = db.scalar(
        select(Expense)
        .where(Expense.id == expense_id, Expense.facility_id == facility.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is None:
        raise NotFound("Expense not found.", code="expense_not_found")
    if row.voided_at is not None:
        raise Conflict("This entry is already cancelled.", code="expense_already_voided")
    reason = reason.strip()
    if not reason:
        raise RuleViolation("Say why you're cancelling it.", code="validation_error")
    close = get_close(db, facility, row.spent_on)
    if close is not None and row.from_drawer:
        raise Conflict("That day is already closed.", code="day_already_closed")
    row.voided_at = clock.now()
    row.voided_by_user_id = user_id
    row.void_reason = reason[:200]
    db.flush()
    audit(
        db,
        action="expense.voided",
        entity_type="expense",
        entity_id=row.id,
        actor=actor,
        facility_id=facility.id,
        details={"amount_paise": row.amount_paise, "reason": row.void_reason},
    )
    return row


def list_expenses(
    db: Session, facility: Facility, start: date, end: date, *, include_voided: bool = False, limit: int = 500
) -> list[Expense]:
    _bounds(facility, start, end)
    q = select(Expense).where(Expense.facility_id == facility.id, Expense.spent_on >= start, Expense.spent_on <= end)
    if not include_voided:
        q = q.where(Expense.voided_at.is_(None))
    return list(db.scalars(q.order_by(Expense.spent_on.desc(), Expense.created_at.desc()).limit(limit)))

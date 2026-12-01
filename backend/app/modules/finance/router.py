"""Money: reports, expenses, what's owed, and the nightly cash count."""

import csv
import io
import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import select

from app.core import clock
from app.core.timeutil import local_day_bounds_utc, zone
from app.modules.commerce.models import Payment, Refund, Sale
from app.modules.finance import service
from app.modules.finance.models import Expense
from app.modules.finance.schemas import (
    CloseIn,
    CloseOut,
    ExpectedCashOut,
    ExpenseIn,
    ExpenseOut,
    OwedOut,
    RecountIn,
    SummaryOut,
    VoidIn,
)
from app.modules.identity.deps import CurrentFacility, DbSession, Perm

router = APIRouter(prefix="/admin/finance", tags=["admin · money"])

DateQ = Annotated[date | None, Query()]


def _range(facility, start: date | None, end: date | None) -> tuple[date, date]:
    today = clock.now().astimezone(zone(facility.timezone)).date()
    end = end or today
    return (start or end.replace(day=1)), end


def _expense_out(e: Expense) -> ExpenseOut:
    return ExpenseOut(
        id=e.id,
        spent_on=e.spent_on,
        category=e.category,
        method=e.method,
        amount_paise=e.amount_paise,
        payee=e.payee,
        note=e.note,
        reference=e.reference,
        from_drawer=e.from_drawer,
        created_at=e.created_at,
        voided_at=e.voided_at,
        void_reason=e.void_reason,
    )


def _close_out(row) -> CloseOut:
    return CloseOut(
        id=row.id,
        business_date=row.business_date,
        opening_float_paise=row.opening_float_paise,
        expected_cash_paise=row.expected_cash_paise,
        counted_cash_paise=row.counted_cash_paise,
        difference_paise=row.difference_paise,
        note=row.note,
        closed_at=row.closed_at,
    )


@router.get("/summary", response_model=SummaryOut)
def summary(
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("reports.view"),
    start: DateQ = None,
    end: DateQ = None,
) -> SummaryOut:
    lo, hi = _range(facility, start, end)
    s = service.summary(db, facility, lo, hi)
    owed = sum(r.due_paise for r in service.owed_to_us(db, facility, limit=1000))
    return SummaryOut(
        **s.__dict__,
        owed_to_us_paise=owed,
        deposits_held_paise=service.deposits_held_paise(db, facility),
    )


@router.get("/owed", response_model=list[OwedOut])
def owed(db: DbSession, facility: CurrentFacility, principal: Perm("reports.view")) -> list[OwedOut]:
    return [OwedOut(**r.__dict__) for r in service.owed_to_us(db, facility)]


@router.get("/expenses", response_model=list[ExpenseOut])
def list_expenses(
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("reports.view"),
    start: DateQ = None,
    end: DateQ = None,
    include_voided: bool = False,
) -> list[ExpenseOut]:
    lo, hi = _range(facility, start, end)
    return [_expense_out(e) for e in service.list_expenses(db, facility, lo, hi, include_voided=include_voided)]


@router.post("/expenses", response_model=ExpenseOut, status_code=201)
def add_expense(
    body: ExpenseIn, db: DbSession, facility: CurrentFacility, principal: Perm("expenses.manage")
) -> ExpenseOut:
    row = service.add_expense(
        db,
        facility,
        spent_on=body.spent_on,
        category=body.category,
        method=body.method,
        amount_paise=body.amount_paise,
        payee=body.payee,
        note=body.note,
        reference=body.reference,
        from_drawer=body.from_drawer,
        actor=principal.actor,
        user_id=principal.id,
    )
    db.commit()
    return _expense_out(row)


@router.post("/expenses/{expense_id}/void", response_model=ExpenseOut)
def void_expense(
    expense_id: uuid.UUID,
    body: VoidIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("expenses.manage"),
) -> ExpenseOut:
    row = service.void_expense(
        db, facility, expense_id, reason=body.reason, actor=principal.actor, user_id=principal.id
    )
    db.commit()
    return _expense_out(row)


@router.get("/cash", response_model=ExpectedCashOut)
def cash_today(
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("cash.close"),
    day: DateQ = None,
    opening_float_paise: int = 0,
) -> ExpectedCashOut:
    today = clock.now().astimezone(zone(facility.timezone)).date()
    day = day or today
    existing = service.get_close(db, facility, day)
    e = service.expected_cash(
        db, facility, day, existing.opening_float_paise if existing else max(opening_float_paise, 0)
    )
    return ExpectedCashOut(**e.__dict__, closed=existing is not None)


@router.get("/closes", response_model=list[CloseOut])
def closes(db: DbSession, facility: CurrentFacility, principal: Perm("cash.close")) -> list[CloseOut]:
    return [_close_out(r) for r in service.list_closes(db, facility)]


@router.post("/closes", response_model=CloseOut, status_code=201)
def close_day(body: CloseIn, db: DbSession, facility: CurrentFacility, principal: Perm("cash.close")) -> CloseOut:
    row = service.close_day(
        db,
        facility,
        body.business_date,
        counted_cash_paise=body.counted_cash_paise,
        opening_float_paise=body.opening_float_paise,
        note=body.note,
        actor=principal.actor,
        user_id=principal.id,
    )
    db.commit()
    return _close_out(row)


@router.post("/closes/{day}/recount", response_model=CloseOut)
def recount(
    day: date, body: RecountIn, db: DbSession, facility: CurrentFacility, principal: Perm("reports.view")
) -> CloseOut:
    row = service.recount(
        db,
        facility,
        day,
        counted_cash_paise=body.counted_cash_paise,
        note=body.note,
        actor=principal.actor,
        user_id=principal.id,
    )
    db.commit()
    return _close_out(row)


@router.get("/export.csv")
def export_csv(
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("reports.view"),
    start: DateQ = None,
    end: DateQ = None,
) -> StreamingResponse:
    """One flat file for the accountant: every rupee in and out, newest first."""
    lo, hi = _range(facility, start, end)
    tz = zone(facility.timezone)
    t0 = local_day_bounds_utc(lo, tz)[0]
    t1 = local_day_bounds_utc(hi, tz)[1]
    rows: list[tuple] = []
    for p, number in db.execute(
        select(Payment, Sale.number)
        .join(Sale, Sale.id == Payment.sale_id)
        .where(
            Payment.facility_id == facility.id,
            Payment.status == "captured",
            Payment.captured_at >= t0,
            Payment.captured_at < t1,
        )
    ).all():
        rows.append(
            (
                p.captured_at.astimezone(tz).strftime("%Y-%m-%d %H:%M"),
                "Money in",
                "sale",
                p.method,
                f"{p.amount_paise / 100:.2f}",
                number,
                p.reference or "",
            )
        )
    for r, number in db.execute(
        select(Refund, Sale.number)
        .join(Sale, Sale.id == Refund.sale_id)
        .where(
            Sale.facility_id == facility.id,
            Refund.status == "processed",
            Refund.processed_at >= t0,
            Refund.processed_at < t1,
        )
    ).all():
        rows.append(
            (
                r.processed_at.astimezone(tz).strftime("%Y-%m-%d %H:%M"),
                "Refund",
                r.reason or "refund",
                r.method or "",
                f"-{r.amount_paise / 100:.2f}",
                number,
                r.reference or "",
            )
        )
    for e in service.list_expenses(db, facility, lo, hi):
        rows.append(
            (
                e.spent_on.strftime("%Y-%m-%d"),
                "Expense",
                e.category,
                e.method,
                f"-{e.amount_paise / 100:.2f}",
                e.payee or "",
                e.note or "",
            )
        )
    rows.sort(key=lambda r: r[0], reverse=True)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Date", "Type", "Detail", "Method", "Amount (INR)", "Reference", "Note"])
    w.writerows(rows)
    name = f"smash-it-up-money-{lo}-to-{hi}.csv"
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )

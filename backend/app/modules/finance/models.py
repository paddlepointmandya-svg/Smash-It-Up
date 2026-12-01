"""Money out and the nightly cash count.

Money *in* is already recorded by ``payments``/``refunds`` (ADR-010); this module adds what the owner needs to
see profit rather than turnover: expenses, and a day-close that reconciles the cash in the drawer against what
the system expected. Both are per facility and per business date (Asia/Kolkata), never per UTC day.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import BigInteger, CheckConstraint, ForeignKey, Index, String, Text, UniqueConstraint, text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, Timestamps, UUIDPk, check_in

EXPENSE_CATEGORIES = (
    "rent",
    "salary",
    "electricity",
    "water",
    "internet",
    "shuttles",
    "equipment",
    "maintenance",
    "marketing",
    "fees",
    "other",
)
EXPENSE_METHODS = ("cash", "upi", "card", "bank_transfer", "other")


class Expense(UUIDPk, Timestamps, Base):
    """Money the business paid out. Never deleted: a mistake is voided, which keeps the trail."""

    __tablename__ = "expenses"
    __table_args__ = (
        CheckConstraint(check_in("category", EXPENSE_CATEGORIES), name="category"),
        CheckConstraint(check_in("method", EXPENSE_METHODS), name="method"),
        CheckConstraint("amount_paise > 0", name="positive_amount"),
        CheckConstraint("voided_at IS NULL OR void_reason IS NOT NULL", name="void_has_reason"),
        Index("ix_expenses_facility_spent_on", "facility_id", "spent_on"),
    )

    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id", ondelete="RESTRICT"))
    spent_on: Mapped[date]
    category: Mapped[str] = mapped_column(String(20))
    method: Mapped[str] = mapped_column(String(16))
    amount_paise: Mapped[int] = mapped_column(BigInteger)
    payee: Mapped[str | None] = mapped_column(String(120))
    note: Mapped[str | None] = mapped_column(String(300))
    reference: Mapped[str | None] = mapped_column(String(100))
    # Cash can come out of the counter drawer or out of the owner's own pocket; only the former affects the
    # nightly count. Ignored for every other method.
    from_drawer: Mapped[bool] = mapped_column(default=True, server_default=text("true"))
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    voided_at: Mapped[datetime | None]
    voided_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    void_reason: Mapped[str | None] = mapped_column(String(200))


class DayClose(UUIDPk, Timestamps, Base):
    """One row per business date: what the drawer should hold, and what reception actually counted."""

    __tablename__ = "day_closes"
    __table_args__ = (
        UniqueConstraint("facility_id", "business_date", name="uq_day_closes_facility_date"),
        CheckConstraint("counted_cash_paise >= 0 AND opening_float_paise >= 0", name="non_negative"),
        CheckConstraint("difference_paise = counted_cash_paise - expected_cash_paise", name="difference"),
        CheckConstraint("note IS NOT NULL OR difference_paise = 0", name="explained"),
    )

    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id", ondelete="RESTRICT"))
    business_date: Mapped[date]
    opening_float_paise: Mapped[int] = mapped_column(BigInteger, default=0)
    # Snapshot of the computed expectation at closing time, so a later edit elsewhere can't rewrite history.
    expected_cash_paise: Mapped[int] = mapped_column(BigInteger)
    counted_cash_paise: Mapped[int] = mapped_column(BigInteger)
    difference_paise: Mapped[int] = mapped_column(BigInteger)
    note: Mapped[str | None] = mapped_column(Text)
    closed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    closed_at: Mapped[datetime]

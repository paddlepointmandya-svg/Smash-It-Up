"""Bookings — the core of CourtOS.

Invariant (enforced by PostgreSQL, not by application code):
    no two bookings in a *blocking* status (held, confirmed, checked_in) overlap on the same court.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Computed,
    ForeignKey,
    Identity,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, TSTZRANGE, ExcludeConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core import clock
from app.models.base import ACTOR_TYPES, BLOCKING_BOOKING_STATUSES, Base, Timestamps, UUIDPk, check_in

BOOKING_STATUSES = ("held", "confirmed", "checked_in", "completed", "cancelled", "expired", "no_show")
BOOKING_SOURCES = ("online", "qr", "reception", "phone", "admin", "agent")
PAYMENT_STATUSES = (
    "unpaid",
    "pending",
    "paid",
    "partially_paid",
    "refund_pending",
    "refunded",
    "partially_refunded",
    "waived",
)


class Booking(UUIDPk, Timestamps, Base):
    __tablename__ = "bookings"
    __table_args__ = (
        CheckConstraint(check_in("status", BOOKING_STATUSES), name="status"),
        CheckConstraint(check_in("source", BOOKING_SOURCES), name="source"),
        CheckConstraint(check_in("payment_status", PAYMENT_STATUSES), name="payment_status"),
        CheckConstraint("end_at > start_at", name="positive_range"),
        CheckConstraint("EXTRACT(EPOCH FROM (end_at - start_at)) = duration_minutes * 60", name="duration_matches"),
        CheckConstraint(
            "price_paise >= 0 AND discount_paise >= 0 AND total_paise >= 0 "
            "AND total_paise = price_paise - discount_paise",
            name="amounts",
        ),
        CheckConstraint("status <> 'held' OR hold_expires_at IS NOT NULL", name="hold_has_expiry"),
        CheckConstraint("customer_id IS NOT NULL OR guest_name IS NOT NULL", name="has_party"),
        ExcludeConstraint(
            ("court_id", "="),
            ("time_range", "&&"),
            using="gist",
            where=text(check_in("status", BLOCKING_BOOKING_STATUSES)),
            name="ex_bookings_court_no_overlap",
        ),
        Index("ix_bookings_court_start", "court_id", "start_at"),
        Index("ix_bookings_facility_start", "facility_id", "start_at"),
        Index("ix_bookings_customer_start", "customer_id", "start_at"),
        Index("ix_bookings_hold_expiry", "hold_expires_at", postgresql_where=text("status = 'held'")),
    )

    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id", ondelete="RESTRICT"))
    court_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("courts.id", ondelete="RESTRICT"))
    reference: Mapped[str] = mapped_column(String(16), unique=True)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("customers.id", ondelete="RESTRICT"))
    guest_name: Mapped[str | None] = mapped_column(String(120))
    source: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(16))
    payment_status: Mapped[str] = mapped_column(String(20), default="unpaid", server_default="unpaid")
    start_at: Mapped[datetime]
    end_at: Mapped[datetime]
    duration_minutes: Mapped[int] = mapped_column(Integer)
    time_range: Mapped[Any] = mapped_column(TSTZRANGE, Computed("tstzrange(start_at, end_at, '[)')", persisted=True))
    hold_expires_at: Mapped[datetime | None]
    price_paise: Mapped[int] = mapped_column(BigInteger)
    discount_paise: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"))
    total_paise: Mapped[int] = mapped_column(BigInteger)
    currency: Mapped[str] = mapped_column(String(3), default="INR", server_default="INR")
    sale_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sales.id", ondelete="SET NULL"), index=True)
    qr_code_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("qr_codes.id", ondelete="SET NULL"))
    notes: Mapped[str | None] = mapped_column(Text)
    customer_note: Mapped[str | None] = mapped_column(String(500))
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    confirmed_at: Mapped[datetime | None]
    checked_in_at: Mapped[datetime | None]
    checked_in_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    checked_out_at: Mapped[datetime | None]
    cancelled_at: Mapped[datetime | None]
    cancelled_by_type: Mapped[str | None] = mapped_column(String(16))
    cancelled_by_id: Mapped[uuid.UUID | None]
    cancel_reason: Mapped[str | None] = mapped_column(String(200))
    no_show_at: Mapped[datetime | None]
    reschedule_count: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))


class BookingStatusHistory(Base):
    """Append-only lifecycle trail (trigger blocks UPDATE/DELETE)."""

    __tablename__ = "booking_status_history"
    __table_args__ = (CheckConstraint(check_in("actor_type", ACTOR_TYPES), name="actor_type"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    booking_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("bookings.id", ondelete="CASCADE"), index=True)
    from_status: Mapped[str | None] = mapped_column(String(16))
    to_status: Mapped[str] = mapped_column(String(16))
    changed_at: Mapped[datetime] = mapped_column(default=clock.now, server_default=func.now())
    actor_type: Mapped[str] = mapped_column(String(16))
    actor_id: Mapped[uuid.UUID | None]
    reason: Mapped[str | None] = mapped_column(String(200))


class IdempotencyRecord(UUIDPk, Base):
    __tablename__ = "idempotency_records"
    __table_args__ = (UniqueConstraint("scope", "key", name="uq_idempotency_records_scope_key"),)

    scope: Mapped[str] = mapped_column(String(200))
    key: Mapped[str] = mapped_column(String(128))
    request_hash: Mapped[str] = mapped_column(String(64))
    response_status: Mapped[int | None] = mapped_column(Integer)
    response_body: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(default=clock.now, server_default=func.now(), index=True)

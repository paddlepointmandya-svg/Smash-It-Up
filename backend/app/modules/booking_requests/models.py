"""Booking requests: players ask for a slot; the desk calls them back and books it (until online payment is live).

A request never holds the court: spam or no-shows can't block real bookings. The slot is re-checked when staff
book it, through the normal booking engine.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, ForeignKey, Index, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core import clock
from app.models.base import Base, Timestamps, UUIDPk, check_in

REQUEST_STATUSES = ("new", "contacted", "booked", "declined")
OPEN_REQUEST_STATUSES = ("new", "contacted")
REQUEST_SOURCES = ("online", "qr")


class BookingRequest(UUIDPk, Timestamps, Base):
    __tablename__ = "booking_requests"
    __table_args__ = (
        CheckConstraint(check_in("status", REQUEST_STATUSES), name="status"),
        CheckConstraint(check_in("source", REQUEST_SOURCES), name="source"),
        CheckConstraint("end_at > start_at", name="time_order"),
        CheckConstraint("status <> 'booked' OR booking_id IS NOT NULL", name="booked_has_booking"),
        Index("ix_booking_requests_facility_status_created", "facility_id", "status", "created_at"),
        Index("ix_booking_requests_phone_created", "phone_e164", "created_at"),
    )

    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id", ondelete="RESTRICT"))
    reference: Mapped[str] = mapped_column(String(12), unique=True)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("customers.id", ondelete="RESTRICT"))
    name: Mapped[str] = mapped_column(String(120))
    phone_e164: Mapped[str] = mapped_column(String(20))
    court_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("courts.id", ondelete="RESTRICT"))  # None = any court
    start_at: Mapped[datetime]
    end_at: Mapped[datetime]
    duration_minutes: Mapped[int] = mapped_column(Integer)
    quoted_price_paise: Mapped[int | None]
    note: Mapped[str | None] = mapped_column(String(500))
    source: Mapped[str] = mapped_column(String(16), default="online", server_default="online")
    status: Mapped[str] = mapped_column(String(16), default="new", server_default="new")
    staff_note: Mapped[str | None] = mapped_column(Text)
    booking_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("bookings.id", ondelete="SET NULL"))
    handled_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    handled_at: Mapped[datetime | None]
    ip: Mapped[str | None] = mapped_column(String(64))


class BookingLookup(UUIDPk, Base):
    """One row per "show me my bookings" attempt, so the open phone lookup can be rate-limited.

    The lookup needs no OTP (ADR-027), which means anyone could otherwise probe numbers one by one; these rows
    are what stops that. They carry no booking data and are never shown to anyone.
    """

    __tablename__ = "booking_lookups"
    __table_args__ = (
        Index("ix_booking_lookups_phone_created", "phone_e164", "created_at"),
        Index("ix_booking_lookups_ip_created", "ip", "created_at"),
    )

    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id", ondelete="RESTRICT"))
    phone_e164: Mapped[str] = mapped_column(String(20))
    ip: Mapped[str | None] = mapped_column(String(64))
    found: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(default=clock.now, server_default=func.now())

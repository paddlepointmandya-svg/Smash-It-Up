"""Facilities, courts, operating hours, maintenance blocks, pricing rules and business settings."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    ARRAY,
    BigInteger,
    Boolean,
    CheckConstraint,
    Computed,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import INT4RANGE, JSONB, TSTZRANGE, ExcludeConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core import clock
from app.models.base import Base, Timestamps, UUIDPk, check_in

COURT_BLOCK_REASONS = ("maintenance", "closure", "event", "coaching", "other")


class Facility(UUIDPk, Timestamps, Base):
    __tablename__ = "facilities"
    __table_args__ = (CheckConstraint("slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'", name="slug_format"),)

    slug: Mapped[str] = mapped_column(String(64), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    legal_name: Mapped[str | None] = mapped_column(String(200))
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Kolkata", server_default="Asia/Kolkata")
    currency: Mapped[str] = mapped_column(String(3), default="INR", server_default="INR")
    phone: Mapped[str | None] = mapped_column(String(20))
    email: Mapped[str | None] = mapped_column(String(254))
    address_line1: Mapped[str | None] = mapped_column(String(200))
    address_line2: Mapped[str | None] = mapped_column(String(200))
    city: Mapped[str | None] = mapped_column(String(80))
    state: Mapped[str | None] = mapped_column(String(80))
    postal_code: Mapped[str | None] = mapped_column(String(12))
    country: Mapped[str] = mapped_column(String(2), default="IN", server_default="IN")
    latitude: Mapped[Decimal | None] = mapped_column(Numeric(9, 6))
    longitude: Mapped[Decimal | None] = mapped_column(Numeric(9, 6))
    gstin: Mapped[str | None] = mapped_column(String(15))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))


class BusinessSetting(UUIDPk, Base):
    __tablename__ = "business_settings"
    __table_args__ = (UniqueConstraint("facility_id", "key", name="uq_business_settings_facility_key"),)

    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id", ondelete="CASCADE"))
    key: Mapped[str] = mapped_column(String(64))
    value: Mapped[dict[str, Any]] = mapped_column(JSONB)
    updated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    updated_at: Mapped[datetime] = mapped_column(default=clock.now, onupdate=clock.now, server_default=func.now())


class Court(UUIDPk, Timestamps, Base):
    """A bookable resource. Sport-agnostic: pickleball today, badminton alongside it later (data, not code)."""

    __tablename__ = "courts"
    __table_args__ = (
        UniqueConstraint("facility_id", "slug", name="uq_courts_facility_slug"),
        UniqueConstraint("facility_id", "code", name="uq_courts_facility_code"),
        CheckConstraint("slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'", name="slug_format"),
        CheckConstraint("sport ~ '^[a-z_]+$'", name="sport_format"),
    )

    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id", ondelete="RESTRICT"), index=True)
    code: Mapped[str] = mapped_column(String(16))
    slug: Mapped[str] = mapped_column(String(64))
    name: Mapped[str] = mapped_column(String(120))
    sport: Mapped[str] = mapped_column(String(32), default="pickleball", server_default="pickleball")
    display_order: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    online_booking_enabled: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    description: Mapped[str | None] = mapped_column(Text)


class CourtOperatingHours(UUIDPk, Base):
    """Weekly opening windows; several per day allowed, never overlapping (exclusion constraint)."""

    __tablename__ = "court_operating_hours"
    __table_args__ = (
        CheckConstraint("day_of_week BETWEEN 0 AND 6", name="day_of_week"),
        CheckConstraint("open_minute >= 0 AND close_minute <= 1440 AND open_minute < close_minute", name="window"),
        ExcludeConstraint(
            ("court_id", "="),
            ("day_of_week", "="),
            ("minute_range", "&&"),
            using="gist",
            name="ex_court_hours_no_overlap",
        ),
    )

    court_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("courts.id", ondelete="CASCADE"), index=True)
    day_of_week: Mapped[int] = mapped_column(SmallInteger)  # 0 = Monday … 6 = Sunday
    open_minute: Mapped[int] = mapped_column(SmallInteger)
    close_minute: Mapped[int] = mapped_column(SmallInteger)
    minute_range: Mapped[Any] = mapped_column(
        INT4RANGE, Computed("int4range(open_minute, close_minute)", persisted=True)
    )


class CourtBlock(UUIDPk, Base):
    """Maintenance / closure / event block. Prevents bookings; serialised with them via the court row lock."""

    __tablename__ = "court_blocks"
    __table_args__ = (
        CheckConstraint("end_at > start_at", name="positive_range"),
        CheckConstraint(check_in("reason", COURT_BLOCK_REASONS), name="reason"),
        ExcludeConstraint(
            ("court_id", "="),
            ("time_range", "&&"),
            using="gist",
            where=text("cancelled_at IS NULL"),
            name="ex_court_blocks_no_overlap",
        ),
    )

    court_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("courts.id", ondelete="RESTRICT"), index=True)
    start_at: Mapped[datetime]
    end_at: Mapped[datetime]
    time_range: Mapped[Any] = mapped_column(TSTZRANGE, Computed("tstzrange(start_at, end_at, '[)')", persisted=True))
    reason: Mapped[str] = mapped_column(String(16))
    note: Mapped[str | None] = mapped_column(Text)
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(default=clock.now, server_default=func.now())
    cancelled_at: Mapped[datetime | None]
    cancelled_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class PricingRule(UUIDPk, Timestamps, Base):
    """Hourly rate for a weekday set + time window. Highest priority wins; ties → court-specific."""

    __tablename__ = "pricing_rules"
    __table_args__ = (
        CheckConstraint(
            "cardinality(days_of_week) > 0 AND days_of_week <@ ARRAY[0,1,2,3,4,5,6]::smallint[]", name="days"
        ),
        CheckConstraint("start_minute >= 0 AND end_minute <= 1440 AND start_minute < end_minute", name="window"),
        CheckConstraint("mod(start_minute, 15) = 0 AND mod(end_minute, 15) = 0", name="quarter_hours"),
        CheckConstraint("rate_per_hour_paise > 0", name="positive_rate"),
        CheckConstraint("valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to", name="validity"),
        Index("ix_pricing_rules_facility_active", "facility_id", "is_active"),
    )

    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id", ondelete="CASCADE"))
    court_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("courts.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(60))
    days_of_week: Mapped[list[int]] = mapped_column(ARRAY(SmallInteger))
    start_minute: Mapped[int] = mapped_column(SmallInteger)
    end_minute: Mapped[int] = mapped_column(SmallInteger)
    rate_per_hour_paise: Mapped[int] = mapped_column(BigInteger)
    priority: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    valid_from: Mapped[date | None]
    valid_to: Mapped[date | None]
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))

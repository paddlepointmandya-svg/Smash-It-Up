"""Customer profiles (CRM core). Customers authenticate by phone OTP."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, String, Text, text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, Timestamps, UUIDPk, check_in

CUSTOMER_SOURCES = ("online", "qr", "reception", "phone", "admin", "agent")


class Customer(UUIDPk, Timestamps, Base):
    __tablename__ = "customers"
    __table_args__ = (CheckConstraint(check_in("source", CUSTOMER_SOURCES), name="source"),)

    phone_e164: Mapped[str] = mapped_column(String(20), unique=True)
    full_name: Mapped[str | None] = mapped_column(String(120))
    email: Mapped[str | None] = mapped_column(String(254))
    notes: Mapped[str | None] = mapped_column(Text)
    is_blocked: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    marketing_opt_in: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    whatsapp_opt_in: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    source: Mapped[str] = mapped_column(String(16), default="online", server_default="online")
    last_seen_at: Mapped[datetime | None]

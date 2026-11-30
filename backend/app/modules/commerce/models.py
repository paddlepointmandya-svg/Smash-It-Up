"""Order-centric commerce core: every payment belongs to a sale; bookings/products/rentals are sale items."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core import clock
from app.models.base import Base, Timestamps, UUIDPk, check_in

SALE_STATUSES = ("open", "paid", "partially_paid", "refund_pending", "refunded", "partially_refunded", "void")
SALE_CHANNELS = ("online", "qr", "reception", "phone", "admin", "agent", "pos")
SALE_ITEM_KINDS = ("court_booking", "booking_adjustment", "product", "rental", "membership", "fee", "discount")
PAYMENT_PROVIDERS = ("mock", "razorpay", "manual")
PAYMENT_METHODS = ("online", "cash", "upi", "card", "bank_transfer", "other")
PAYMENT_STATUSES = ("created", "pending", "captured", "failed", "cancelled")
REFUND_STATUSES = ("pending", "processed", "failed")
REFUND_METHODS = ("cash", "upi", "card", "bank_transfer", "other", "provider")


class Sale(UUIDPk, Timestamps, Base):
    __tablename__ = "sales"
    __table_args__ = (
        CheckConstraint(check_in("status", SALE_STATUSES), name="status"),
        CheckConstraint(check_in("channel", SALE_CHANNELS), name="channel"),
        CheckConstraint(
            "paid_paise >= 0 AND refunded_paise >= 0 AND refund_pending_paise >= 0"
            " AND refunded_paise + refund_pending_paise <= paid_paise",
            name="money",
        ),
        Index("ix_sales_facility_created", "facility_id", "created_at"),
    )

    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id", ondelete="RESTRICT"))
    number: Mapped[str] = mapped_column(String(20), unique=True)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("customers.id", ondelete="RESTRICT"), index=True)
    channel: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(20), default="open", server_default="open")
    subtotal_paise: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"))
    discount_paise: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"))
    tax_paise: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"))
    total_paise: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"))
    paid_paise: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"))
    refunded_paise: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"))
    # Refunds recorded but not yet handed back (counter refunds await settlement at reception).
    refund_pending_paise: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"))
    notes: Mapped[str | None] = mapped_column(Text)
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    voided_at: Mapped[datetime | None]


class SaleItem(UUIDPk, Base):
    __tablename__ = "sale_items"
    __table_args__ = (
        CheckConstraint(check_in("kind", SALE_ITEM_KINDS), name="kind"),
        CheckConstraint("quantity > 0", name="quantity"),
        CheckConstraint(
            "kind IN ('booking_adjustment', 'discount') OR unit_price_paise >= 0", name="non_negative_price"
        ),
        CheckConstraint("line_total_paise = unit_price_paise * quantity - discount_paise", name="line_total"),
    )

    sale_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sales.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(24))
    booking_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("bookings.id", ondelete="SET NULL"), index=True)
    product_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("products.id", ondelete="RESTRICT"), index=True)
    description: Mapped[str] = mapped_column(String(200))
    quantity: Mapped[int] = mapped_column(Integer, default=1, server_default=text("1"))
    unit_price_paise: Mapped[int] = mapped_column(BigInteger)
    discount_paise: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"))
    line_total_paise: Mapped[int] = mapped_column(BigInteger)
    tax_rate_bps: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    tax_paise: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"))
    created_at: Mapped[datetime] = mapped_column(default=clock.now, server_default=func.now())


class Payment(UUIDPk, Timestamps, Base):
    __tablename__ = "payments"
    __table_args__ = (
        CheckConstraint(check_in("provider", PAYMENT_PROVIDERS), name="provider"),
        CheckConstraint(check_in("method", PAYMENT_METHODS), name="method"),
        CheckConstraint(check_in("status", PAYMENT_STATUSES), name="status"),
        CheckConstraint("amount_paise > 0", name="positive_amount"),
        CheckConstraint("status <> 'captured' OR captured_at IS NOT NULL", name="captured_has_time"),
    )

    sale_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sales.id", ondelete="RESTRICT"), index=True)
    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id", ondelete="RESTRICT"))
    provider: Mapped[str] = mapped_column(String(16))
    method: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(16))
    amount_paise: Mapped[int] = mapped_column(BigInteger)
    currency: Mapped[str] = mapped_column(String(3), default="INR", server_default="INR")
    provider_order_id: Mapped[str | None] = mapped_column(String(64), unique=True)
    provider_payment_id: Mapped[str | None] = mapped_column(String(64), unique=True)
    reference: Mapped[str | None] = mapped_column(String(100))
    idempotency_key: Mapped[str | None] = mapped_column(String(128), unique=True)
    failure_reason: Mapped[str | None] = mapped_column(String(200))
    captured_at: Mapped[datetime | None]
    collected_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    metadata_json: Mapped[dict[str, Any]] = mapped_column(
        "metadata", JSONB, default=dict, server_default=text("'{}'::jsonb")
    )


class PaymentEvent(UUIDPk, Base):
    """Raw provider webhook events; UNIQUE(provider, event_id) makes processing idempotent."""

    __tablename__ = "payment_events"
    __table_args__ = (UniqueConstraint("provider", "event_id", name="uq_payment_events_provider_event"),)

    provider: Mapped[str] = mapped_column(String(16))
    event_id: Mapped[str] = mapped_column(String(100))
    event_type: Mapped[str] = mapped_column(String(60))
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB)
    received_at: Mapped[datetime] = mapped_column(default=clock.now, server_default=func.now())
    processed_at: Mapped[datetime | None]
    processing_error: Mapped[str | None] = mapped_column(String(200))


class Refund(UUIDPk, Base):
    __tablename__ = "refunds"
    __table_args__ = (
        CheckConstraint(check_in("status", REFUND_STATUSES), name="status"),
        CheckConstraint("amount_paise > 0", name="positive_amount"),
        CheckConstraint(f"method IS NULL OR {check_in('method', REFUND_METHODS)}", name="method"),
        CheckConstraint("status <> 'processed' OR processed_at IS NOT NULL", name="processed_has_time"),
    )

    payment_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("payments.id", ondelete="RESTRICT"), index=True)
    sale_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sales.id", ondelete="RESTRICT"), index=True)
    amount_paise: Mapped[int] = mapped_column(BigInteger)
    status: Mapped[str] = mapped_column(String(16))
    reason: Mapped[str | None] = mapped_column(String(200))
    provider_refund_id: Mapped[str | None] = mapped_column(String(64), unique=True)
    created_by_type: Mapped[str] = mapped_column(String(16))
    created_by_id: Mapped[uuid.UUID | None]
    created_at: Mapped[datetime] = mapped_column(default=clock.now, server_default=func.now())
    processed_at: Mapped[datetime | None]
    # How the money went back: "provider" for gateway refunds, the counter method for settled manual refunds.
    method: Mapped[str | None] = mapped_column(String(16))
    reference: Mapped[str | None] = mapped_column(String(100))
    processed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

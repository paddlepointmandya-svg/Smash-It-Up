"""API models for payments and refunds. Money = integer paise; times in the facility timezone."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field

from app.modules.commerce.models import Payment, Refund


class RefundOut(BaseModel):
    id: uuid.UUID
    amount_paise: int
    status: str
    reason: str | None
    created_at: datetime
    processed_at: datetime | None = None
    provider: str
    method: str | None = None  # how the money went back ("provider" for gateway refunds)
    reference: str | None = None
    can_settle: bool = False  # a pending counter refund that reception still has to hand back


class AdminRefundOut(RefundOut):
    sale_id: uuid.UUID
    sale_number: str
    booking_id: uuid.UUID | None
    booking_reference: str | None
    customer_name: str | None


class RefundPage(BaseModel):
    items: list[AdminRefundOut]


class SettleRefundIn(BaseModel):
    method: Literal["cash", "upi", "card", "bank_transfer", "other"]
    reference: str | None = Field(default=None, max_length=100)


def _local(dt: datetime | None, tz: ZoneInfo) -> datetime | None:
    return dt.astimezone(tz) if dt is not None else None


def refund_out(refund: Refund, payment: Payment, tz: ZoneInfo) -> RefundOut:
    return RefundOut(
        id=refund.id,
        amount_paise=refund.amount_paise,
        status=refund.status,
        reason=refund.reason,
        created_at=_local(refund.created_at, tz),  # type: ignore[arg-type]
        processed_at=_local(refund.processed_at, tz),
        provider=payment.provider,
        method=refund.method,
        reference=refund.reference,
        can_settle=refund.status == "pending" and payment.provider == "manual",
    )

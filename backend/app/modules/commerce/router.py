"""Payment webhooks (signed), counter-refund settlement, and the development-only mock gateway."""

import uuid
from collections.abc import Mapping
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from app.core.errors import AppError, NotFound
from app.core.timeutil import zone
from app.modules.bookings.models import Booking
from app.modules.commerce import service as commerce
from app.modules.commerce.models import Payment, Sale
from app.modules.commerce.providers import MOCK_SIGNATURE_HEADER, mock_provider
from app.modules.commerce.schemas import AdminRefundOut, RefundPage, SettleRefundIn, refund_out
from app.modules.customers.models import Customer
from app.modules.identity.deps import CurrentFacility, DbSession, Perm

router = APIRouter(prefix="/payments", tags=["payments"])
admin_router = APIRouter(prefix="/admin/refunds", tags=["admin · refunds"])
dev_router = APIRouter(prefix="/dev/mock-gateway", tags=["dev · mock gateway"])

_WEBHOOK_ATTEMPTS = 3


class WebhookAck(BaseModel):
    status: str
    detail: str | None = None


def _process_webhook(db: DbSession, provider: str, raw: bytes, headers: Mapping[str, str]) -> WebhookAck:
    """Run + commit; transient conflicts (a booking moved mid-flight) roll back and retry the whole event."""
    for attempt in range(1, _WEBHOOK_ATTEMPTS + 1):
        try:
            result = commerce.handle_webhook(db, provider, raw, headers)
            db.commit()
            return WebhookAck(status=result.status, detail=result.detail)
        except AppError as exc:
            db.rollback()
            if exc.code not in commerce.TRANSIENT_CODES or attempt == _WEBHOOK_ATTEMPTS:
                raise
    raise AssertionError("unreachable")


@router.post("/webhooks/{provider}", response_model=WebhookAck)
async def webhook(provider: str, request: Request, db: DbSession) -> WebhookAck:
    raw = await request.body()  # raw bytes: signatures are computed over the exact payload
    headers = {k.lower(): v for k, v in request.headers.items()}
    return await run_in_threadpool(_process_webhook, db, provider, raw, headers)


# --- counter refunds ------------------------------------------------------------------------------------
def _admin_refunds(db: DbSession, facility, rows) -> list[AdminRefundOut]:
    tz = zone(facility.timezone)
    sale_ids = {sale.id for _, _, sale in rows}
    bookings = (
        {b.sale_id: b for b in db.scalars(select(Booking).where(Booking.sale_id.in_(sale_ids)))} if sale_ids else {}
    )
    customer_ids = {s.customer_id for _, _, s in rows if s.customer_id} | {
        b.customer_id for b in bookings.values() if b.customer_id
    }
    customers = (
        {c.id: c for c in db.scalars(select(Customer).where(Customer.id.in_(customer_ids)))} if customer_ids else {}
    )
    out: list[AdminRefundOut] = []
    for refund, payment, sale in rows:
        booking = bookings.get(sale.id)
        customer = customers.get(sale.customer_id or (booking.customer_id if booking else None))
        out.append(
            AdminRefundOut(
                **refund_out(refund, payment, tz).model_dump(),
                sale_id=sale.id,
                sale_number=sale.number,
                booking_id=booking.id if booking else None,
                booking_reference=booking.reference if booking else None,
                customer_name=(customer.full_name if customer else None) or (booking.guest_name if booking else None),
            )
        )
    return out


@admin_router.get("", response_model=RefundPage)
def list_refunds(
    db: DbSession,
    facility: CurrentFacility,
    _: Perm("payments.collect"),
    status: Literal["pending", "processed", "failed"] = "pending",
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
) -> RefundPage:
    rows = commerce.list_refunds(db, facility.id, status=status, limit=limit)
    return RefundPage(items=_admin_refunds(db, facility, rows))


@admin_router.post("/{refund_id}/settle", response_model=AdminRefundOut)
def settle_refund(
    refund_id: uuid.UUID,
    body: SettleRefundIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("payments.collect"),
) -> AdminRefundOut:
    refund = commerce.settle_refund(
        db, facility.id, refund_id, method=body.method, reference=body.reference, actor=principal.actor
    )
    db.commit()
    payment, sale = db.get(Payment, refund.payment_id), db.get(Sale, refund.sale_id)
    return _admin_refunds(db, facility, [(refund, payment, sale)])[0]


# --- development-only mock gateway ----------------------------------------------------------------------
class MockOrderOut(BaseModel):
    order_id: str
    amount_paise: int
    currency: str
    merchant: str
    status: str


class SimulateIn(BaseModel):
    outcome: Literal["success", "failure"]


def _payment(db: DbSession, order_id: str) -> Payment:
    payment = db.scalar(select(Payment).where(Payment.provider == "mock", Payment.provider_order_id == order_id))
    if payment is None:
        raise NotFound("Unknown mock order.", code="unknown_order")
    return payment


@dev_router.get("/orders/{order_id}", response_model=MockOrderOut)
def mock_order(order_id: str, db: DbSession) -> MockOrderOut:
    p = _payment(db, order_id)
    return MockOrderOut(
        order_id=order_id,
        amount_paise=p.amount_paise,
        currency=p.currency,
        merchant="Smash It Up (TEST MODE)",
        status=p.status,
    )


@dev_router.post("/orders/{order_id}/simulate", response_model=WebhookAck)
def simulate(order_id: str, body: SimulateIn, db: DbSession) -> WebhookAck:
    """Acts like the gateway calling our webhook: builds and *signs* an event, then runs the real handler."""
    p = _payment(db, order_id)
    provider = mock_provider()
    raw = provider.build_event(
        event_type="payment.captured" if body.outcome == "success" else "payment.failed",
        order_id=order_id,
        amount_paise=p.amount_paise,
        currency=p.currency,
    )
    db.rollback()  # end the read transaction; the handler opens its own
    return _process_webhook(db, "mock", raw, {MOCK_SIGNATURE_HEADER: provider.sign(raw)})

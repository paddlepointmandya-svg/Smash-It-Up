"""Payment webhooks (signed) and the development-only mock gateway."""

from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from app.core.errors import NotFound
from app.modules.commerce.models import Payment
from app.modules.commerce.providers import MOCK_SIGNATURE_HEADER, mock_provider
from app.modules.commerce.service import handle_webhook
from app.modules.identity.deps import DbSession

router = APIRouter(prefix="/payments", tags=["payments"])
dev_router = APIRouter(prefix="/dev/mock-gateway", tags=["dev · mock gateway"])


class WebhookAck(BaseModel):
    status: str
    detail: str | None = None


@router.post("/webhooks/{provider}", response_model=WebhookAck)
async def webhook(provider: str, request: Request, db: DbSession) -> WebhookAck:
    raw = await request.body()  # raw bytes: signatures are computed over the exact payload
    headers = {k.lower(): v for k, v in request.headers.items()}

    def process() -> WebhookAck:
        result = handle_webhook(db, provider, raw, headers)
        db.commit()
        return WebhookAck(status=result.status, detail=result.detail)

    return await run_in_threadpool(process)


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
    result = handle_webhook(db, "mock", raw, {MOCK_SIGNATURE_HEADER: provider.sign(raw)})
    db.commit()
    return WebhookAck(status=result.status, detail=result.detail)

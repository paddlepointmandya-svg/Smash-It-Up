"""Payment provider adapters.

``MockProvider`` behaves like a real gateway: orders are created server-side, and success/failure arrive
only as HMAC-signed webhooks that pass through the same verification + idempotency path Razorpay will use
(ADR-014). The Razorpay adapter lands in Phase 4 behind the same interface.
"""

from __future__ import annotations

import hmac
import json
import secrets
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Literal, Protocol

from app.core import clock
from app.core.config import get_settings
from app.core.errors import AppError, NotFound
from app.core.security import hmac_sha256_hex

MOCK_SIGNATURE_HEADER = "x-mock-signature"


@dataclass(frozen=True)
class ProviderOrder:
    order_id: str
    checkout: dict[str, Any]


@dataclass(frozen=True)
class ProviderEvent:
    event_id: str
    type: str  # payment.captured | payment.failed | refund.processed | <other>
    order_id: str | None
    payment_id: str | None
    refund_id: str | None
    amount_paise: int | None
    currency: str | None
    raw: dict[str, Any]


@dataclass(frozen=True)
class ProviderRefund:
    refund_id: str
    status: Literal["processed", "pending"]


class PaymentProvider(Protocol):
    name: str

    def create_order(
        self, *, amount_paise: int, currency: str, receipt: str, notes: dict[str, str]
    ) -> ProviderOrder: ...

    def verify_webhook(self, raw_body: bytes, headers: Mapping[str, str]) -> bool: ...

    def parse_event(self, raw_body: bytes) -> ProviderEvent: ...

    def refund(self, *, provider_payment_id: str, amount_paise: int, notes: dict[str, str]) -> ProviderRefund: ...


class MockProvider:
    name = "mock"

    def _secret(self) -> str:
        return get_settings().mock_webhook_secret

    def create_order(self, *, amount_paise: int, currency: str, receipt: str, notes: dict[str, str]) -> ProviderOrder:
        order_id = f"order_mock_{secrets.token_hex(8)}"
        return ProviderOrder(
            order_id=order_id,
            checkout={
                "type": "mock",
                "order_id": order_id,
                "amount_paise": amount_paise,
                "currency": currency,
                "url": f"{get_settings().public_base_url}/pay/mock/{order_id}",
            },
        )

    def sign(self, raw_body: bytes) -> str:
        return hmac_sha256_hex(self._secret(), raw_body)

    def verify_webhook(self, raw_body: bytes, headers: Mapping[str, str]) -> bool:
        signature = headers.get(MOCK_SIGNATURE_HEADER) or ""
        return bool(signature) and hmac.compare_digest(signature, self.sign(raw_body))

    def parse_event(self, raw_body: bytes) -> ProviderEvent:
        try:
            data = json.loads(raw_body)
            body = data["data"]
            return ProviderEvent(
                event_id=str(data["id"]),
                type=str(data["type"]),
                order_id=body.get("order_id"),
                payment_id=body.get("payment_id"),
                refund_id=body.get("refund_id"),
                amount_paise=int(body["amount_paise"]) if body.get("amount_paise") is not None else None,
                currency=body.get("currency"),
                raw=data,
            )
        except (ValueError, KeyError, TypeError) as exc:
            raise AppError("Malformed webhook payload.", code="invalid_payload") from exc

    def refund(self, *, provider_payment_id: str, amount_paise: int, notes: dict[str, str]) -> ProviderRefund:
        return ProviderRefund(refund_id=f"rfnd_mock_{secrets.token_hex(8)}", status="processed")

    def build_event(self, *, event_type: str, order_id: str, amount_paise: int, currency: str = "INR") -> bytes:
        """Used only by the dev mock-gateway to emit a realistic signed webhook."""
        payload = {
            "id": f"evt_mock_{secrets.token_hex(8)}",
            "type": event_type,
            "created_at": clock.now().isoformat(),
            "data": {
                "order_id": order_id,
                "payment_id": f"pay_mock_{secrets.token_hex(8)}" if event_type == "payment.captured" else None,
                "amount_paise": amount_paise,
                "currency": currency,
            },
        }
        return json.dumps(payload, separators=(",", ":")).encode()


_PROVIDERS: dict[str, PaymentProvider] = {"mock": MockProvider()}


def get_provider(name: str | None = None) -> PaymentProvider:
    key = name or get_settings().payment_provider
    provider = _PROVIDERS.get(key)
    if provider is None:
        raise NotFound("Unknown payment provider.", code="unknown_provider")
    return provider


def mock_provider() -> MockProvider:
    provider = _PROVIDERS["mock"]
    assert isinstance(provider, MockProvider)
    return provider

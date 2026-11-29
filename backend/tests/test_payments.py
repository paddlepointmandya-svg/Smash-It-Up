"""Payments through the HTTP API: signed webhooks, idempotency, failures, late payments, refunds, permissions."""

import json
from datetime import UTC, datetime

import pytest
from sqlalchemy import select

from app.core import clock
from app.modules.commerce.models import Payment, PaymentEvent, Refund
from app.modules.commerce.providers import MOCK_SIGNATURE_HEADER, mock_provider
from tests.conftest import auth, customer_token, make_staff, staff_token
from tests.helpers import ist

API = "/api/v1"
NOW = datetime(2026, 12, 1, 4, 30, tzinfo=UTC)  # Tue 10:00 IST


@pytest.fixture
def ctx(client, seeded):
    clock.freeze(NOW)
    owner = staff_token(client)
    courts = client.get(f"{API}/admin/courts", headers=auth(owner)).json()
    return {"owner": owner, "c1": courts[0]["id"], "c2": courts[1]["id"]}


def book(client, token, court_id, start, key=None, minutes=60):
    headers = auth(token) | ({"Idempotency-Key": key} if key else {})
    return client.post(
        f"{API}/me/bookings",
        headers=headers,
        json={"court_id": court_id, "start_at": start.isoformat(), "duration_minutes": minutes},
    )


def simulate(client, order_id, outcome="success"):
    return client.post(f"{API}/dev/mock-gateway/orders/{order_id}/simulate", json={"outcome": outcome})


def signed_post(client, raw: bytes, signature: str | None = None):
    sig = signature if signature is not None else mock_provider().sign(raw)
    return client.post(
        f"{API}/payments/webhooks/mock",
        content=raw,
        headers={MOCK_SIGNATURE_HEADER: sig, "Content-Type": "application/json"},
    )


def test_unsigned_or_tampered_webhook_rejected(client, ctx):
    token = customer_token(client)
    order = book(client, token, ctx["c1"], ist(2026, 12, 1, 18)).json()["payment"]["checkout"]["order_id"]
    raw = mock_provider().build_event(event_type="payment.captured", order_id=order, amount_paise=60_000)
    r = signed_post(client, raw, signature="deadbeef")
    assert r.status_code == 400 and r.json()["error"]["code"] == "invalid_signature"
    tampered = raw.replace(b"60000", b"100")
    assert signed_post(client, tampered, signature=mock_provider().sign(raw)).status_code == 400


def test_duplicate_webhook_is_idempotent(client, ctx, db):
    token = customer_token(client)
    order = book(client, token, ctx["c1"], ist(2026, 12, 1, 18)).json()["payment"]["checkout"]["order_id"]
    raw = mock_provider().build_event(event_type="payment.captured", order_id=order, amount_paise=60_000)
    assert signed_post(client, raw).json()["status"] == "processed"
    assert signed_post(client, raw).json()["status"] == "duplicate"
    assert db.scalar(select(Payment).where(Payment.provider_order_id == order)).status == "captured"
    assert len(db.scalars(select(PaymentEvent)).all()) == 1


def test_amount_mismatch_never_confirms(client, ctx):
    token = customer_token(client)
    data = book(client, token, ctx["c1"], ist(2026, 12, 1, 18)).json()
    raw = mock_provider().build_event(
        event_type="payment.captured", order_id=data["payment"]["checkout"]["order_id"], amount_paise=100
    )
    r = signed_post(client, raw)
    assert r.json() == {"status": "rejected", "detail": "amount_mismatch"}
    assert client.get(f"{API}/me/bookings/{data['booking']['id']}", headers=auth(token)).json()["status"] == "held"


def test_failed_payment_keeps_hold_and_retry_succeeds(client, ctx):
    token = customer_token(client)
    data = book(client, token, ctx["c1"], ist(2026, 12, 1, 18)).json()
    simulate(client, data["payment"]["checkout"]["order_id"], "failure")
    b = client.get(f"{API}/me/bookings/{data['booking']['id']}", headers=auth(token)).json()
    assert (b["status"], b["payment_status"]) == ("held", "unpaid")
    retry = client.post(f"{API}/me/bookings/{b['id']}/payments", headers=auth(token)).json()
    simulate(client, retry["payment"]["checkout"]["order_id"])
    b = client.get(f"{API}/me/bookings/{b['id']}", headers=auth(token)).json()
    assert (b["status"], b["payment_status"], b["paid_paise"]) == ("confirmed", "paid", 60_000)


def test_late_payment_reconfirms_when_slot_still_free(client, ctx):
    token = customer_token(client)
    data = book(client, token, ctx["c1"], ist(2026, 12, 1, 18)).json()
    clock.advance(minutes=12)
    assert client.post(f"{API}/admin/maintenance/expire-holds", headers=auth(ctx["owner"])).json()["expired_holds"] == 1
    simulate(client, data["payment"]["checkout"]["order_id"])
    assert client.get(f"{API}/me/bookings/{data['booking']['id']}", headers=auth(token)).json()["status"] == "confirmed"


def test_late_payment_refunded_when_slot_taken(client, ctx, db):
    first = customer_token(client, "+919000000021", "First")
    data = book(client, first, ctx["c1"], ist(2026, 12, 1, 18)).json()
    clock.advance(minutes=12)
    second = customer_token(client, "+919000000022", "Second")
    assert book(client, second, ctx["c1"], ist(2026, 12, 1, 18)).status_code == 201
    simulate(client, data["payment"]["checkout"]["order_id"])
    b = client.get(f"{API}/me/bookings/{data['booking']['id']}", headers=auth(first)).json()
    assert (b["status"], b["payment_status"]) == ("expired", "refunded")
    assert db.scalar(select(Refund)).reason == "slot_no_longer_available"


def test_customer_cancellation_policy(client, ctx):
    # Smash It Up: ≥ 24 h before start → 60 % refund; later → no refund (cancelling still frees the court).
    token = customer_token(client)
    early = book(client, token, ctx["c1"], ist(2026, 12, 3, 18)).json()  # 56 h ahead
    simulate(client, early["payment"]["checkout"]["order_id"])
    mine = client.get(f"{API}/me/bookings/{early['booking']['id']}", headers=auth(token)).json()
    assert (mine["refund_if_cancelled_percent"], mine["refund_if_cancelled_paise"]) == (60, 36_000)
    r = client.post(f"{API}/me/bookings/{early['booking']['id']}/cancel", headers=auth(token), json={})
    assert r.status_code == 200 and (r.json()["status"], r.json()["payment_status"]) == (
        "cancelled",
        "partially_refunded",
    )
    assert r.json()["paid_paise"] == 24_000  # 40 % kept

    late = book(client, token, ctx["c2"], ist(2026, 12, 1, 13)).json()  # starts 3 h from now (< 24 h)
    simulate(client, late["payment"]["checkout"]["order_id"])
    mine = client.get(f"{API}/me/bookings/{late['booking']['id']}", headers=auth(token)).json()
    assert mine["can_cancel"] and not mine["can_reschedule"]
    assert (mine["refund_if_cancelled_percent"], mine["refund_if_cancelled_paise"]) == (0, 0)
    r = client.post(
        f"{API}/me/bookings/{late['booking']['id']}/reschedule",
        headers=auth(token),
        json={"start_at": ist(2026, 12, 1, 14).isoformat()},
    )
    assert r.status_code == 409 and r.json()["error"]["code"] == "change_window_closed"
    r = client.post(f"{API}/me/bookings/{late['booking']['id']}/cancel", headers=auth(token), json={})
    assert r.status_code == 200 and (r.json()["status"], r.json()["payment_status"]) == ("cancelled", "paid")
    free = book(client, customer_token(client, "+919000000055", "Next"), ctx["c2"], ist(2026, 12, 1, 13))
    assert free.status_code == 201  # the court was freed for someone else


def test_reception_cannot_refund_but_manager_can(client, ctx, db):
    make_staff(db, "reception", "desk@smashitup.in")
    make_staff(db, "manager", "mgr@smashitup.in")
    desk = staff_token(client, "desk@smashitup.in", "Staff-Pass-2026!")
    walk_in = client.post(
        f"{API}/admin/bookings",
        headers=auth(desk),
        json={
            "court_id": ctx["c1"],
            "start_at": ist(2026, 12, 1, 18).isoformat(),
            "duration_minutes": 60,
            "phone": "+919000000031",
            "name": "Kiran",
            "payment": {"method": "cash"},
        },
    )
    assert walk_in.status_code == 201, walk_in.text
    booking_id = walk_in.json()["id"]
    assert walk_in.json()["payment_status"] == "paid"
    r = client.post(
        f"{API}/admin/bookings/{booking_id}/cancel", headers=auth(desk), json={"reason": "Rain", "refund_mode": "full"}
    )
    assert r.status_code == 403 and r.json()["error"]["details"]["missing_permissions"] == ["payments.refund"]
    mgr = staff_token(client, "mgr@smashitup.in", "Staff-Pass-2026!")
    r = client.post(
        f"{API}/admin/bookings/{booking_id}/cancel", headers=auth(mgr), json={"reason": "Rain", "refund_mode": "full"}
    )
    body = r.json()
    assert r.status_code == 200 and body["payment_status"] == "refund_pending"
    assert body["balance_paise"] == 0  # nothing is due on a cancelled booking
    # Cash goes back by hand: the refund is owed (pending) until the desk records handing it over.
    refund = body["refunds"][0]
    assert refund["status"] == "pending" and refund["provider"] == "manual" and refund["can_settle"]
    assert body["refund_pending_paise"] == walk_in.json()["total_paise"] and body["paid_paise"] == 0
    pending = client.get(f"{API}/admin/refunds", headers=auth(desk)).json()["items"]
    assert [p["id"] for p in pending] == [refund["id"]]
    assert pending[0]["booking_reference"] == body["reference"] and pending[0]["customer_name"] == "Kiran"
    settled = client.post(
        f"{API}/admin/refunds/{refund['id']}/settle", headers=auth(desk), json={"method": "cash", "reference": "drawer"}
    )
    assert settled.status_code == 200, settled.text
    assert settled.json()["status"] == "processed" and settled.json()["method"] == "cash"
    assert not settled.json()["can_settle"]
    again = client.post(f"{API}/admin/refunds/{refund['id']}/settle", headers=auth(desk), json={"method": "cash"})
    assert again.status_code == 409 and again.json()["error"]["code"] == "refund_not_settleable"
    after = client.get(f"{API}/admin/bookings/{booking_id}", headers=auth(desk)).json()
    assert after["refund_pending_paise"] == 0 and after["refunds"][0]["status"] == "processed"
    assert after["payment_status"] == "refunded"
    assert client.get(f"{API}/admin/refunds", headers=auth(desk)).json()["items"] == []


def test_pay_later_then_collect_and_overpayment_guard(client, ctx):
    owner = ctx["owner"]
    created = client.post(
        f"{API}/admin/bookings",
        headers=auth(owner),
        json={
            "court_id": ctx["c2"],
            "start_at": ist(2026, 12, 1, 11).isoformat(),
            "duration_minutes": 90,
            "name": "Walk-in group",
            "payment": {"method": "pay_later"},
        },
    ).json()
    assert (created["status"], created["payment_status"], created["balance_paise"]) == ("confirmed", "unpaid", 60_000)
    r = client.post(
        f"{API}/admin/bookings/{created['id']}/payments",
        headers=auth(owner),
        json={"method": "upi", "amount_paise": 70_000},
    )
    assert r.status_code == 422 and r.json()["error"]["code"] == "overpayment"
    r = client.post(
        f"{API}/admin/bookings/{created['id']}/payments",
        headers=auth(owner),
        json={"method": "upi", "reference": "UTR123"},
    )
    assert r.json()["payment_status"] == "paid" and r.json()["payments"][0]["method"] == "upi"


def test_idempotent_booking_creation(client, ctx):
    token = customer_token(client)
    first = book(client, token, ctx["c1"], ist(2026, 12, 1, 18), key="idem-key-0001")
    again = book(client, token, ctx["c1"], ist(2026, 12, 1, 18), key="idem-key-0001")
    assert first.status_code == again.status_code == 201
    assert first.json()["booking"]["id"] == again.json()["booking"]["id"]
    other = book(client, token, ctx["c2"], ist(2026, 12, 1, 18), key="idem-key-0001")
    assert other.status_code == 409 and other.json()["error"]["code"] == "idempotency_conflict"


def test_customers_are_isolated(client, ctx):
    alice = customer_token(client, "+919000000041", "Alice")
    bob = customer_token(client, "+919000000042", "Bob")
    data = book(client, alice, ctx["c1"], ist(2026, 12, 1, 18)).json()
    assert client.get(f"{API}/me/bookings/{data['booking']['id']}", headers=auth(bob)).status_code == 404
    assert (
        client.post(f"{API}/me/bookings/{data['booking']['id']}/cancel", headers=auth(bob), json={}).status_code == 404
    )
    assert client.get(f"{API}/me/bookings", headers=auth(bob)).json() == []


def test_public_booking_view_requires_signed_link(client, ctx):
    token = customer_token(client)
    data = book(client, token, ctx["c1"], ist(2026, 12, 1, 18)).json()
    simulate(client, data["payment"]["checkout"]["order_id"])
    url = client.get(f"{API}/me/bookings/{data['booking']['id']}", headers=auth(token)).json()["view_url"]
    ref, k = url.split("/booking/")[1].split("?k=")
    assert (
        client.get(f"{API}/public/bookings/{ref}", params={"k": k}).json()["customer_phone_masked"] == "+91******3210"
    )
    assert client.get(f"{API}/public/bookings/{ref}", params={"k": "x" * 22}).status_code == 404
    svg = client.get(f"{API}/public/bookings/{ref}/qr.svg", params={"k": k})
    assert svg.status_code == 200 and svg.headers["content-type"].startswith("image/svg+xml")


def test_webhook_event_payload_stored(client, ctx, db):
    token = customer_token(client)
    order = book(client, token, ctx["c1"], ist(2026, 12, 1, 18)).json()["payment"]["checkout"]["order_id"]
    simulate(client, order)
    event = db.scalar(select(PaymentEvent))
    assert event.processed_at is not None and event.event_type == "payment.captured"
    assert json.dumps(event.payload)  # JSON-serialisable for audits

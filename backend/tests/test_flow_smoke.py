"""End-to-end happy path through the HTTP API: QR scan → availability → hold → mock pay → confirmed → check-in."""

from datetime import UTC, datetime

from app.core import clock
from tests.conftest import auth, customer_token, staff_token

API = "/api/v1"


def test_qr_to_checkin_happy_path(client, seeded):
    clock.freeze(datetime(2026, 12, 1, 10, 0, tzinfo=UTC))  # Tue 15:30 IST
    codes = client.get(f"{API}/admin/qr-codes", headers=auth(staff_token(client))).json()
    court_qr = next(c for c in codes if c["kind"] == "court" and "Court 1" in c["label"])
    resolved = client.get(f"{API}/public/qr/{court_qr['code']}").json()
    assert resolved["court_slug"] == "court-1"

    avail = client.get(
        f"{API}/public/facilities/smash-it-up/availability",
        params={"date": "2026-12-01", "duration_minutes": 60, "court_id": resolved["court_id"]},
    ).json()
    slot = next(
        s for s in avail["courts"][0]["slots"] if s["available"] and s["start_at"].startswith("2026-12-01T18:00")
    )
    assert slot["price_paise"] == 60_000 and slot["labels"] == ["Peak"]

    token = customer_token(client)
    r = client.post(
        f"{API}/me/bookings",
        headers={**auth(token), "Idempotency-Key": "smoke-key-0001"},
        json={
            "court_id": resolved["court_id"],
            "start_at": slot["start_at"],
            "duration_minutes": 60,
            "source": "qr",
            "qr_code": court_qr["code"],
        },
    )
    assert r.status_code == 201, r.text
    checkout = r.json()
    assert checkout["booking"]["status"] == "held" and checkout["booking"]["source"] == "qr"
    assert checkout["booking"]["payment_status"] == "pending"
    order_id = checkout["payment"]["checkout"]["order_id"]

    sim = client.post(f"{API}/dev/mock-gateway/orders/{order_id}/simulate", json={"outcome": "success"})
    assert sim.status_code == 200 and sim.json()["status"] == "processed", sim.text
    booking = client.get(f"{API}/me/bookings/{checkout['booking']['id']}", headers=auth(token)).json()
    assert booking["status"] == "confirmed" and booking["payment_status"] == "paid"
    assert booking["view_url"].startswith("https://book.test/booking/SIU-")

    clock.freeze(datetime(2026, 12, 1, 12, 20, tzinfo=UTC))  # 17:50 IST, check-in window open
    r = client.post(
        f"{API}/admin/check-in/scan", headers=auth(staff_token(client)), json={"payload": booking["view_url"]}
    )
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "checked_in"
    assert [h["to_status"] for h in r.json()["history"]] == ["held", "confirmed", "checked_in"]

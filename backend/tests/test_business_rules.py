"""Smash It Up rules confirmed by the owner on 2026-11-29 (see app/seed_venue.py):

- open 05:00–23:00 every day;
- bookings of at least 1 hour (60 / 90 / 120 minutes);
- cancelling 24 h or more before the start refunds 60 %; later cancellations refund nothing, but customers may
  still cancel (until the start) so the court can be sold again; online reschedules close at the 24 h cutoff.
"""

from datetime import UTC, datetime

import pytest

from app.core import clock
from tests.conftest import auth, customer_token, staff_token
from tests.helpers import ist

API = "/api/v1"
NOW = datetime(2026, 12, 1, 4, 30, tzinfo=UTC)  # Tue 10:00 IST
PEAK = 60_000


@pytest.fixture
def ctx(client, seeded):
    clock.freeze(NOW)
    owner = staff_token(client)
    courts = client.get(f"{API}/admin/courts", headers=auth(owner)).json()
    return {"owner": owner, "c1": courts[0]["id"], "c2": courts[1]["id"]}


def book(client, token, court_id, start, minutes=60):
    return client.post(
        f"{API}/me/bookings",
        headers=auth(token),
        json={"court_id": court_id, "start_at": start.isoformat(), "duration_minutes": minutes},
    )


def paid_booking(client, token, court_id, start):
    data = book(client, token, court_id, start).json()
    order = data["payment"]["checkout"]["order_id"]
    assert (
        client.post(f"{API}/dev/mock-gateway/orders/{order}/simulate", json={"outcome": "success"}).status_code == 200
    )
    return data["booking"]["id"]


def test_public_policy_states_the_rules(client, ctx):
    policy = client.get(f"{API}/public/facilities/smash-it-up").json()["policy"]
    assert policy["allowed_durations"] == [60, 90, 120]
    assert policy["cancellation_cutoff_minutes"] == 24 * 60
    assert (policy["refund_percent_before_cutoff"], policy["refund_percent_after_cutoff"]) == (60, 0)
    assert policy["late_cancellation_allowed"] is True


def test_open_from_five_am_to_eleven_pm_every_day(client, ctx):
    token = customer_token(client)
    for day in (2, 5, 6):  # Wed, Sat, Sun
        assert book(client, token, ctx["c1"], ist(2026, 12, day, 5)).status_code == 201, day  # first slot
        r = book(client, token, ctx["c1"], ist(2026, 12, day, 4, 30))
        assert r.json()["error"]["code"] == "outside_operating_hours"
        r = book(client, token, ctx["c2"], ist(2026, 12, day, 22, 30))  # would end 23:30
        assert r.json()["error"]["code"] == "outside_operating_hours"
        token = customer_token(client, f"+91900000{day:04d}", f"Player {day}")  # stay under the hold limit
    slots = client.get(
        f"{API}/public/facilities/smash-it-up/availability",
        params={"date": "2026-12-02", "duration_minutes": 60, "court_id": ctx["c2"]},
    ).json()["courts"][0]["slots"]
    assert slots[0]["start_at"].startswith("2026-12-02T05:00") and slots[0]["price_paise"] == 40_000
    assert slots[-1]["start_at"].startswith("2026-12-02T22:00")


def test_minimum_one_hour(client, ctx):
    token = customer_token(client)
    r = book(client, token, ctx["c1"], ist(2026, 12, 2, 18), minutes=30)
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_duration"
    assert book(client, token, ctx["c1"], ist(2026, 12, 2, 18), minutes=60).status_code == 201


@pytest.mark.parametrize(
    ("start", "percent", "refund"),
    [
        (ist(2026, 12, 3, 18), 60, PEAK * 60 // 100),  # 56 h ahead
        (ist(2026, 12, 2, 10), 60, 24_000),  # exactly 24 h ahead (Wed 10:00, off-peak ₹400) → 60 %
        (ist(2026, 12, 2, 9, 30), 0, 0),  # 23.5 h ahead → nothing back
        (ist(2026, 12, 1, 18), 0, 0),  # same day
    ],
)
def test_cancellation_refund_follows_the_24_hour_rule(client, ctx, start, percent, refund):
    token = customer_token(client)
    booking_id = paid_booking(client, token, ctx["c1"], start)
    mine = client.get(f"{API}/me/bookings/{booking_id}", headers=auth(token)).json()
    assert mine["can_cancel"] is True
    assert (mine["refund_if_cancelled_percent"], mine["refund_if_cancelled_paise"]) == (percent, refund)
    r = client.post(f"{API}/me/bookings/{booking_id}/cancel", headers=auth(token), json={})
    assert r.status_code == 200 and r.json()["status"] == "cancelled"
    assert r.json()["paid_paise"] == mine["total_paise"] - refund  # what the venue keeps


def test_no_cancellation_once_the_session_started(client, ctx):
    token = customer_token(client)
    booking_id = paid_booking(client, token, ctx["c1"], ist(2026, 12, 1, 11))
    clock.freeze(ist(2026, 12, 1, 11, 5))
    token = customer_token(client)
    assert client.get(f"{API}/me/bookings/{booking_id}", headers=auth(token)).json()["can_cancel"] is False
    r = client.post(f"{API}/me/bookings/{booking_id}/cancel", headers=auth(token), json={})
    assert r.status_code == 409 and r.json()["error"]["code"] == "change_window_closed"


def test_staff_policy_refund_uses_the_same_rule(client, ctx):
    token = customer_token(client)
    early = paid_booking(client, token, ctx["c1"], ist(2026, 12, 3, 18))
    late = paid_booking(client, token, ctx["c2"], ist(2026, 12, 1, 18))
    for booking_id, expected in ((early, PEAK * 60 // 100), (late, 0)):
        r = client.post(
            f"{API}/admin/bookings/{booking_id}/cancel",
            headers=auth(ctx["owner"]),
            json={"reason": "Customer called", "refund_mode": "policy"},
        )
        assert r.status_code == 200, r.text
        assert sum(x["amount_paise"] for x in r.json()["refunds"]) == expected


def test_unconfirmed_hold_cancels_without_any_charge(client, ctx):
    token = customer_token(client)
    data = book(client, token, ctx["c1"], ist(2026, 12, 1, 18)).json()
    mine = client.get(f"{API}/me/bookings/{data['booking']['id']}", headers=auth(token)).json()
    assert mine["can_cancel"] and mine["refund_if_cancelled_paise"] == 0
    r = client.post(f"{API}/me/bookings/{data['booking']['id']}/cancel", headers=auth(token), json={})
    assert r.status_code == 200 and r.json()["status"] == "cancelled" and r.json()["paid_paise"] == 0


def test_shipped_price_is_400_per_hour_every_day_and_admin_can_change_it(client, seeded_venue):
    clock.freeze(NOW)
    owner = staff_token(client)
    rules = client.get(f"{API}/admin/pricing-rules", headers=auth(owner)).json()
    assert [(r["name"], r["rate_per_hour_paise"], r["start_minute"], r["end_minute"]) for r in rules] == [
        ("Standard", 40_000, 5 * 60, 23 * 60)
    ]
    assert sorted(rules[0]["days_of_week"]) == [0, 1, 2, 3, 4, 5, 6]
    r = client.patch(
        f"{API}/admin/pricing-rules/{rules[0]['id']}", headers=auth(owner), json={"rate_per_hour_paise": 45_000}
    )
    assert r.status_code == 200, r.text
    court = client.get(f"{API}/admin/courts", headers=auth(owner)).json()[0]["id"]
    slots = client.get(
        f"{API}/public/facilities/smash-it-up/availability",
        params={"date": "2026-12-05", "duration_minutes": 60, "court_id": court},
    ).json()["courts"][0]["slots"]
    assert {s["price_paise"] for s in slots} == {45_000}

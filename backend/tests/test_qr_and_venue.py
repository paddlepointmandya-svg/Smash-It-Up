"""QR codes, venue administration (courts, hours, pricing, policy) and the live board."""

from datetime import UTC, datetime

import pytest

from app.core import clock
from tests.conftest import auth, customer_token, make_staff, staff_token
from tests.helpers import ist

API = "/api/v1"


@pytest.fixture
def owner(client, seeded):
    clock.freeze(datetime(2026, 12, 1, 4, 30, tzinfo=UTC))  # Tue 10:00 IST
    return staff_token(client)


def test_default_qr_codes_resolve_and_count_scans(client, owner):
    codes = client.get(f"{API}/admin/qr-codes", headers=auth(owner)).json()
    assert sorted(c["kind"] for c in codes) == ["court", "court", "facility"]
    court = next(c for c in codes if c["kind"] == "court")
    assert court["url"] == f"https://book.test/q/{court['code']}"
    for _ in range(2):
        assert client.get(f"{API}/public/qr/{court['code']}").status_code == 200
    again = {c["id"]: c for c in client.get(f"{API}/admin/qr-codes", headers=auth(owner)).json()}
    assert again[court["id"]]["scan_count"] == 2


def test_rotating_a_qr_code_disables_the_old_sticker(client, owner):
    court = next(c for c in client.get(f"{API}/admin/qr-codes", headers=auth(owner)).json() if c["kind"] == "court")
    new = client.post(f"{API}/admin/qr-codes/{court['id']}/rotate", headers=auth(owner)).json()
    assert new["code"] != court["code"] and new["court_id"] == court["court_id"]
    r = client.get(f"{API}/public/qr/{court['code']}")
    assert r.status_code == 404 and r.json()["error"]["code"] == "qr_inactive"
    assert client.get(f"{API}/public/qr/{new['code']}").status_code == 200


def test_qr_images_svg_and_png(client, owner):
    qr = client.get(f"{API}/admin/qr-codes", headers=auth(owner)).json()[0]
    svg = client.get(f"{API}/admin/qr-codes/{qr['id']}/image?format=svg", headers=auth(owner))
    png = client.get(f"{API}/admin/qr-codes/{qr['id']}/image?format=png&scale=8", headers=auth(owner))
    assert svg.headers["content-type"].startswith("image/svg+xml") and b"<svg" in svg.content
    assert png.content[:8] == b"\x89PNG\r\n\x1a\n"


def test_qr_booking_records_source_and_code(client, owner):
    court = next(c for c in client.get(f"{API}/admin/qr-codes", headers=auth(owner)).json() if c["kind"] == "court")
    token = customer_token(client)
    r = client.post(
        f"{API}/me/bookings",
        headers=auth(token),
        json={
            "court_id": court["court_id"],
            "start_at": ist(2026, 12, 1, 18).isoformat(),
            "duration_minutes": 60,
            "source": "online",
            "qr_code": court["code"],
        },
    )
    assert r.status_code == 201 and r.json()["booking"]["source"] == "qr"


def test_new_court_is_bookable_and_gets_a_qr(client, owner):
    r = client.post(
        f"{API}/admin/courts",
        headers=auth(owner),
        json={
            "code": "P1",
            "slug": "pickleball-1",
            "name": "Pickleball Court 1",
            "sport": "pickleball",
            "display_order": 3,
        },
    )
    assert r.status_code == 201
    court_id = r.json()["id"]
    windows = [{"day_of_week": d, "open_minute": 420, "close_minute": 1320} for d in range(7)]
    assert (
        client.put(
            f"{API}/admin/courts/{court_id}/operating-hours", headers=auth(owner), json={"windows": windows}
        ).status_code
        == 200
    )
    codes = client.get(f"{API}/admin/qr-codes", headers=auth(owner)).json()
    assert any(c["court_id"] == court_id for c in codes)
    avail = client.get(
        f"{API}/public/facilities/smash-it-up/availability",
        params={"date": "2026-12-01", "duration_minutes": 60, "court_id": court_id},
    ).json()
    assert avail["courts"][0]["court"]["sport"] == "pickleball"
    assert avail["courts"][0]["slots"][0]["start_at"].startswith("2026-12-01T07:00")


def test_overlapping_hours_rejected(client, owner):
    court_id = client.get(f"{API}/admin/courts", headers=auth(owner)).json()[0]["id"]
    windows = [
        {"day_of_week": 0, "open_minute": 360, "close_minute": 720},
        {"day_of_week": 0, "open_minute": 700, "close_minute": 900},
    ]
    r = client.put(f"{API}/admin/courts/{court_id}/operating-hours", headers=auth(owner), json={"windows": windows})
    assert r.status_code == 422 and r.json()["error"]["code"] == "overlapping_hours"


def test_pricing_rule_changes_flow_into_availability(client, owner):
    rule = client.post(
        f"{API}/admin/pricing-rules",
        headers=auth(owner),
        json={
            "name": "Happy hour",
            "days_of_week": [1],
            "start_minute": 900,
            "end_minute": 960,
            "rate_per_hour_paise": 30_000,
            "priority": 5,
        },
    ).json()
    avail = client.get(
        f"{API}/public/facilities/smash-it-up/availability", params={"date": "2026-12-01", "duration_minutes": 60}
    ).json()
    slot = next(s for s in avail["courts"][0]["slots"] if s["start_at"].startswith("2026-12-01T15:00"))
    assert (slot["price_paise"], slot["labels"]) == (30_000, ["Happy hour"])
    client.delete(f"{API}/admin/pricing-rules/{rule['id']}", headers=auth(owner))
    avail = client.get(
        f"{API}/public/facilities/smash-it-up/availability", params={"date": "2026-12-01", "duration_minutes": 60}
    ).json()
    slot = next(s for s in avail["courts"][0]["slots"] if s["start_at"].startswith("2026-12-01T15:00"))
    assert slot["price_paise"] == 40_000


def test_policy_update_owner_only(client, owner, db):
    make_staff(db, "manager", "mgr@smashitup.in")
    mgr = staff_token(client, "mgr@smashitup.in", "Staff-Pass-2026!")
    policy = client.get(f"{API}/admin/settings/booking-policy", headers=auth(owner)).json()
    policy["hold_minutes"] = 7
    assert client.put(f"{API}/admin/settings/booking-policy", headers=auth(mgr), json=policy).status_code == 403
    r = client.put(f"{API}/admin/settings/booking-policy", headers=auth(owner), json=policy)
    assert r.status_code == 200 and r.json()["hold_minutes"] == 7
    bad = {**policy, "allowed_durations": [45]}
    assert client.put(f"{API}/admin/settings/booking-policy", headers=auth(owner), json=bad).status_code == 422


def test_live_board_and_public_status(client, owner):
    courts = client.get(f"{API}/admin/courts", headers=auth(owner)).json()
    client.post(
        f"{API}/admin/bookings",
        headers=auth(owner),
        json={
            "court_id": courts[0]["id"],
            "start_at": ist(2026, 12, 1, 10).isoformat(),
            "duration_minutes": 60,
            "name": "Morning player",
            "payment": {"method": "cash"},
        },
    )
    client.post(
        f"{API}/admin/court-blocks",
        headers=auth(owner),
        json={
            "court_id": courts[1]["id"],
            "start_at": ist(2026, 12, 1, 9, 30).isoformat(),
            "end_at": ist(2026, 12, 1, 11).isoformat(),
            "reason": "maintenance",
            "note": "Floor cleaning",
        },
    )
    live = client.get(f"{API}/admin/live", headers=auth(owner)).json()
    states = {c["court"]["code"]: c for c in live["courts"]}
    assert states["C1"]["state"] == "booked" and states["C1"]["current"]["customer_name"] == "Morning player"
    assert states["C2"]["state"] == "maintenance"
    public = {c["court"]["code"]: c for c in client.get(f"{API}/public/facilities/smash-it-up/court-status").json()}
    assert public["C1"]["state"] == "in_use" and "customer_name" not in public["C1"]
    assert public["C1"]["next_free_at"].startswith("2026-12-01T11:00")


def test_staff_availability_offers_current_slot(client, owner):
    clock.freeze(ist(2026, 12, 1, 18, 10))
    owner = staff_token(client)  # the clock jumped 8 h: the earlier 15-minute token has (correctly) expired
    params = {"date": "2026-12-01", "duration_minutes": 60}
    public = client.get(f"{API}/public/facilities/smash-it-up/availability", params=params).json()
    staff = client.get(f"{API}/admin/availability", params=params, headers=auth(owner)).json()
    pick = lambda data: next(s for s in data["courts"][0]["slots"] if s["start_at"].startswith("2026-12-01T18:00"))  # noqa: E731
    assert (pick(public)["available"], pick(public)["reason"]) == (False, "past")
    assert pick(staff)["available"] is True


def test_customer_admin_search_and_detail(client, owner):
    customer_token(client, "+919812345678", "Meera Iyer")
    page = client.get(f"{API}/admin/customers", params={"q": "meera"}, headers=auth(owner)).json()
    assert page["total"] == 1
    detail = client.get(f"{API}/admin/customers/{page['items'][0]['id']}", headers=auth(owner)).json()
    assert detail["bookings_count"] == 0 and detail["lifetime_spend_paise"] == 0

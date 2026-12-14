"""QR codes, venue administration (courts, hours, pricing, policy) and the live board."""

import importlib.util
from datetime import UTC, datetime
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import text

from app.core import clock
from tests.conftest import auth, customer_token, make_staff, staff_token
from tests.helpers import ist

API = "/api/v1"


@pytest.fixture
def owner(client, seeded):
    clock.freeze(datetime(2026, 12, 1, 4, 30, tzinfo=UTC))  # Tue 10:00 IST
    return staff_token(client)


def test_default_qr_codes_are_readable_resolve_and_count_scans(client, owner):
    codes = client.get(f"{API}/admin/qr-codes", headers=auth(owner)).json()
    assert sorted((c["kind"], c["code"]) for c in codes) == [
        ("court", "court-1"),
        ("court", "court-2"),
        ("facility", "smash-it-up"),
    ]
    court = next(c for c in codes if c["code"] == "court-1")
    assert court["url"] == "https://book.test/q/court-1"
    for _ in range(2):
        r = client.get(f"{API}/public/qr/court-1")
        assert r.status_code == 200 and (r.json()["kind"], r.json()["court_slug"]) == ("court", "court-1")
    again = {c["id"]: c for c in client.get(f"{API}/admin/qr-codes", headers=auth(owner)).json()}
    assert again[court["id"]]["scan_count"] == 2
    entrance = client.get(f"{API}/public/qr/smash-it-up").json()
    assert (entrance["kind"], entrance["court_slug"]) == ("facility", None)
    assert client.get(f"{API}/public/qr/%20COURT-2%20").json()["court_slug"] == "court-2"  # typed by hand


def test_printed_codes_are_permanent(client, owner):
    before = {c["id"]: c["code"] for c in client.get(f"{API}/admin/qr-codes", headers=auth(owner)).json()}
    again = client.post(f"{API}/admin/qr-codes/ensure", headers=auth(owner)).json()
    assert {c["id"]: c["code"] for c in again} == before
    some_id = next(iter(before))
    assert client.post(f"{API}/admin/qr-codes/{some_id}/rotate", headers=auth(owner)).status_code in (404, 405)


def _add_court(client, owner, *, code: str, slug: str, order: int) -> str:
    r = client.post(
        f"{API}/admin/courts",
        headers=auth(owner),
        json={"code": code, "slug": slug, "name": f"Court {code}", "sport": "pickleball", "display_order": order},
    )
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_a_taken_or_long_slug_falls_back_to_another_code(client, owner):
    clash = _add_court(client, owner, code="X1", slug="smash-it-up", order=5)  # same as the entrance code
    long = _add_court(client, owner, code="X2", slug="the-long-court-by-the-back-wall-1", order=6)  # 33 chars
    codes = {c["court_id"]: c["code"] for c in client.get(f"{API}/admin/qr-codes", headers=auth(owner)).json()}
    assert codes[clash] == "smash-it-up-smash-it-up"
    assert len(codes[long]) == 10 and "-" not in codes[long]
    assert client.get(f"{API}/public/qr/{codes[long]}").json()["court_slug"] == "the-long-court-by-the-back-wall-1"


def _run_migration_0010(db) -> None:
    path = Path(__file__).resolve().parents[1] / "alembic" / "versions" / "20261214_0010_permanent_qr_codes.py"
    spec = importlib.util.spec_from_file_location("migration_0010", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with Operations.context(MigrationContext.configure(db.connection())):
        module.upgrade()


def test_migration_0010_makes_old_random_codes_readable_in_place(db, seeded_venue):
    # Codes printed before ADR-030 were random, and a rotated sticker left a retired row behind.
    db.execute(text("UPDATE qr_codes SET code = 'r' || substr(md5(id::text), 1, 9), scan_count = 7"))
    db.execute(
        text(
            "INSERT INTO qr_codes (id, facility_id, court_id, kind, code, label, is_active, created_at) "
            "SELECT gen_random_uuid(), facility_id, court_id, kind, 'oldsticker', label, false, now() "
            "FROM qr_codes WHERE kind = 'facility'"
        )
    )
    before = dict(db.execute(text("SELECT id, court_id FROM qr_codes WHERE is_active")).all())

    _run_migration_0010(db)

    after = db.execute(
        text(
            "SELECT q.id, q.court_id, q.code, q.scan_count, q.is_active, c.slug FROM qr_codes q "
            "LEFT JOIN courts c ON c.id = q.court_id"
        )
    ).all()
    active = [r for r in after if r.is_active]
    assert {r.id: r.court_id for r in active} == before  # same rows, same targets
    assert sorted(r.code for r in active) == ["court-1", "court-2", "smash-it-up"]
    assert all(r.code == (r.slug or "smash-it-up") and r.scan_count == 7 for r in active)
    assert [r.code for r in after if not r.is_active] == ["oldsticker"]  # retired rows are left alone
    _run_migration_0010(db)  # running it again changes nothing
    assert sorted(db.execute(text("SELECT code FROM qr_codes WHERE is_active")).scalars()) == [
        "court-1",
        "court-2",
        "smash-it-up",
    ]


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
    assert [c["code"] for c in codes if c["court_id"] == court_id] == ["pickleball-1"]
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

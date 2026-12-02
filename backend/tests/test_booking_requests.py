"""Booking requests: public submit → desk inbox → book/decline (real PostgreSQL)."""

from datetime import timedelta

import pytest

from app.core import clock
from tests.conftest import auth, make_staff, staff_token
from tests.helpers import ist

PUB = "/api/v1/public/facilities/smash-it-up/booking-requests"
ADM = "/api/v1/admin/booking-requests"
NOW = ist(2026, 12, 1, 9, 0)


@pytest.fixture(autouse=True)
def _frozen():
    clock.freeze(NOW)
    yield
    clock.unfreeze()


@pytest.fixture
def owner(client, seeded_venue):
    return auth(staff_token(client))


def _body(hour=18, **kw):
    when = ist(2026, 12, 3, hour)
    return {"name": "Asha Rao", "phone": "9876543210", "start_at": when.isoformat(), "duration_minutes": 60, **kw}


def test_submit_creates_request_and_desk_sees_it(client, owner):
    r = client.post(PUB, json=_body())
    assert r.status_code == 201, r.text
    assert r.json()["reference"].startswith("REQ") and r.json()["quoted_price_paise"] == 40_000
    assert client.get(f"{ADM}/count", headers=owner).json() == {"new": 1}
    rows = client.get(ADM, headers=owner).json()
    assert len(rows) == 1 and rows[0]["phone"] == "+919876543210" and rows[0]["slot_free"] is True


def test_request_never_blocks_the_court(client, owner):
    assert client.post(PUB, json=_body()).status_code == 201
    # someone else can still request and the slot is still free for both courts
    assert client.post(PUB, json=_body(phone="9123456780", name="Ravi")).status_code == 201


def test_rejects_closed_hours_and_bad_input(client, owner):
    assert client.post(PUB, json=_body(hour=4)).status_code in (409, 422)  # before opening
    assert client.post(PUB, json=_body(name="A", phone="9123456782")).status_code == 422


def test_per_phone_limit(client, owner):
    codes = [client.post(PUB, json=_body(hour=h)).status_code for h in (10, 11, 12, 13)]
    assert codes[:3] == [201, 201, 201] and codes[3] == 429


def test_book_creates_confirmed_booking_and_closes_request(client, owner):
    client.post(PUB, json=_body())
    rid = client.get(ADM, headers=owner).json()[0]["id"]
    r = client.post(f"{ADM}/{rid}/book", json={}, headers=owner)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "booked" and r.json()["booking_reference"]
    assert client.get(ADM, headers=owner).json() == []
    assert client.get(f"{ADM}?status=booked", headers=owner).json()[0]["id"] == rid
    again = client.post(f"{ADM}/{rid}/book", json={}, headers=owner)
    assert again.status_code == 409 and again.json()["error"]["code"] == "request_closed"


def test_any_court_falls_through_to_the_free_one(client, owner):
    for phone in ("9876500001", "9876500002", "9876500003"):
        assert client.post(PUB, json=_body(phone=phone)).status_code == 201
    ids = [x["id"] for x in client.get(ADM, headers=owner).json()]
    assert [client.post(f"{ADM}/{i}/book", json={}, headers=owner).status_code for i in ids[:2]] == [200, 200]
    # both courts now taken: the last open request is flagged and booking it fails cleanly
    row = client.get(ADM, headers=owner).json()[0]
    assert row["id"] == ids[2] and row["slot_free"] is False
    assert client.post(f"{ADM}/{ids[2]}/book", json={}, headers=owner).status_code == 409
    # and a brand-new request for that time is refused up front
    r = client.post(PUB, json=_body(phone="9876500004"))
    assert r.status_code == 409 and r.json()["error"]["code"] == "slot_unavailable"


def test_contacted_then_declined(client, owner):
    client.post(PUB, json=_body())
    rid = client.get(ADM, headers=owner).json()[0]["id"]
    r = client.post(f"{ADM}/{rid}/mark", json={"status": "contacted", "staff_note": "No answer"}, headers=owner)
    assert r.json()["status"] == "contacted" and client.get(f"{ADM}/count", headers=owner).json() == {"new": 0}
    assert client.post(f"{ADM}/{rid}/mark", json={"status": "declined"}, headers=owner).json()["status"] == "declined"
    assert client.get(ADM, headers=owner).json() == []


def test_staff_only_and_reception_can_work_it(client, db, owner):
    assert client.get(ADM).status_code == 401
    make_staff(db, "reception", "desk@smashitup.in")
    db.commit()
    h = auth(staff_token(client, "desk@smashitup.in", "Staff-Pass-2026!"))
    client.post(PUB, json=_body())
    rid = client.get(ADM, headers=h).json()[0]["id"]
    assert client.post(f"{ADM}/{rid}/book", json={}, headers=h).status_code == 200


def test_past_slot_refused(client, owner):
    when = NOW - timedelta(hours=2)
    r = client.post(PUB, json={**_body(), "start_at": when.isoformat()})
    assert r.status_code in (409, 422)


def test_book_it_can_take_money_at_the_desk(client, owner):
    client.post(PUB, json=_body())
    rid = client.get(ADM, headers=owner).json()[0]["id"]
    r = client.post(f"{ADM}/{rid}/book", json={"payment_method": "upi", "payment_reference": "UTR123"}, headers=owner)
    assert r.status_code == 200, r.text
    ref = r.json()["booking_reference"]
    rows = client.get("/api/v1/admin/bookings", headers=owner).json()
    row = next(b for b in (rows if isinstance(rows, list) else rows.get("items", [])) if b["reference"] == ref)
    assert row["status"] == "confirmed" and row["balance_paise"] == 0 and row["paid_paise"] == 40_000


LOOKUP = "/api/v1/public/facilities/smash-it-up/my-bookings"


def test_player_sees_own_slots_with_just_a_number(client, owner):
    client.post(PUB, json=_body())
    r = client.post(LOOKUP, json={"phone": "9876543210"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["phone_masked"] == "+91·····3210"  # never the whole number back
    assert len(body["rows"]) == 1
    row = body["rows"][0]
    assert row["kind"] == "request" and row["status"] == "new" and row["due_paise"] == 40_000
    # nothing that would identify the player to someone guessing numbers
    assert "name" not in row and "phone" not in row
    rid = client.get(ADM, headers=owner).json()[0]["id"]
    client.post(f"{ADM}/{rid}/book", json={}, headers=owner)
    rows = client.post(LOOKUP, json={"phone": "+91 98765 43210"}).json()["rows"]
    assert len(rows) == 1 and rows[0]["kind"] == "booking" and rows[0]["status"] == "confirmed"
    assert rows[0]["court_name"] and rows[0]["due_paise"] == 40_000  # pay at the desk


def test_lookup_of_an_unknown_number_says_nothing(client, owner):
    client.post(PUB, json=_body())
    assert client.post(LOOKUP, json={"phone": "9000000001"}).json()["rows"] == []


def test_lookup_is_rate_limited_against_number_guessing(client, owner):
    codes = [client.post(LOOKUP, json={"phone": "9000000002"}).status_code for _ in range(13)]
    assert codes[:12] == [200] * 12 and codes[12] == 429
    # a different number from the same network still works until the wider limit
    assert client.post(LOOKUP, json={"phone": "9000000003"}).status_code == 200

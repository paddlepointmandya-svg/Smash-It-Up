"""Money: reports, expenses, what's owed, and the nightly cash count (real PostgreSQL).

The figures here are what the owner reads to decide things, so each test states the rupees it expects.
"""

import pytest

from app.core import clock
from tests.conftest import auth, make_staff, staff_token
from tests.helpers import ist

API = "/api/v1/admin"
FIN = f"{API}/finance"
NOW = ist(2026, 12, 2, 6, 0)
TODAY = "2026-12-02"


@pytest.fixture
def ctx(client, seeded_venue):
    clock.freeze(NOW)
    owner = auth(staff_token(client))
    courts = client.get(f"{API}/courts", headers=owner).json()
    yield {"owner": owner, "c1": courts[0]["id"], "c2": courts[1]["id"]}
    clock.unfreeze()


def _book(client, h, court_id, hour, method="cash", minutes=60, name="Walk-in"):
    r = client.post(
        f"{API}/bookings",
        headers=h,
        json={
            "court_id": court_id,
            "start_at": ist(2026, 12, 2, hour).isoformat(),
            "duration_minutes": minutes,
            "name": name,
            "payment": {"method": method},
        },
    )
    assert r.status_code == 201, r.text
    return r.json()


def _expense(client, h, amount, category="shuttles", method="cash", spent_on=TODAY, **kw):
    return client.post(
        f"{FIN}/expenses",
        headers=h,
        json={"spent_on": spent_on, "category": category, "method": method, "amount_paise": amount, **kw},
    )


def test_summary_adds_up_income_expenses_and_net(client, ctx):
    h = ctx["owner"]
    _book(client, h, ctx["c1"], 7, "cash")  # ₹400 cash
    _book(client, h, ctx["c1"], 9, "upi", minutes=90)  # ₹600 UPI
    _book(client, h, ctx["c2"], 7, "pay_later")  # ₹400 owed, no money in
    assert _expense(client, h, 90_000, "shuttles", "cash").status_code == 201  # ₹900 out
    s = client.get(f"{FIN}/summary", headers=h).json()
    assert s["money_in_paise"] == 100_000 and s["money_in_by_method"] == {"cash": 40_000, "upi": 60_000}
    assert s["expenses_paise"] == 90_000 and s["expenses_by_category"] == {"shuttles": 90_000}
    assert s["net_paise"] == 10_000  # ₹1000 in − ₹900 out
    assert s["owed_to_us_paise"] == 40_000  # the pay-later booking
    assert s["sold_paise"] == 140_000 and s["sold_by_stream"]["courts"] == 140_000
    assert s["bookings_count"] == 3 and s["refunds_out_paise"] == 0


def test_refund_lowers_income_only_once_it_is_handed_over(client, ctx, db):
    h = ctx["owner"]
    b = _book(client, h, ctx["c1"], 21, "cash")
    cancel = client.post(f"{API}/bookings/{b['id']}/cancel", headers=h, json={"reason": "Rain", "refund_mode": "full"})
    assert cancel.status_code == 200, cancel.text
    s = client.get(f"{FIN}/summary", headers=h).json()
    assert s["refunds_out_paise"] == 0 and s["refunds_pending_paise"] == 40_000  # owed, not yet paid out
    assert s["net_paise"] == 40_000
    refund_id = cancel.json()["refunds"][0]["id"]
    assert client.post(f"{API}/refunds/{refund_id}/settle", headers=h, json={"method": "cash"}).status_code == 200
    s = client.get(f"{FIN}/summary", headers=h).json()
    assert s["refunds_out_paise"] == 40_000 and s["refunds_out_by_method"] == {"cash": 40_000}
    assert s["refunds_pending_paise"] == 0 and s["net_paise"] == 0


def test_cash_drawer_expectation_and_close(client, ctx):
    h = ctx["owner"]
    _book(client, h, ctx["c1"], 7, "cash")  # +₹400
    _book(client, h, ctx["c1"], 9, "card")  # card never touches the drawer
    _expense(client, h, 15_000, "maintenance", "cash")  # −₹150
    cash = client.get(f"{FIN}/cash?opening_float_paise=50000", headers=h).json()
    assert (cash["collected_paise"], cash["expenses_paise"], cash["refunded_paise"]) == (40_000, 15_000, 0)
    assert cash["expected_paise"] == 75_000 and cash["closed"] is False  # ₹500 float + ₹400 − ₹150
    short = client.post(
        f"{FIN}/closes",
        headers=h,
        json={"business_date": TODAY, "counted_cash_paise": 74_000, "opening_float_paise": 50_000},
    )
    assert short.status_code == 422 and short.json()["error"]["code"] == "difference_needs_note"
    ok = client.post(
        f"{FIN}/closes",
        headers=h,
        json={
            "business_date": TODAY,
            "counted_cash_paise": 74_000,
            "opening_float_paise": 50_000,
            "note": "₹10 short, gave change",
        },
    )
    assert ok.status_code == 201, ok.text
    assert ok.json()["difference_paise"] == -1_000 and ok.json()["expected_cash_paise"] == 75_000
    again = client.post(
        f"{FIN}/closes", headers=h, json={"business_date": TODAY, "counted_cash_paise": 75_000, "note": "x"}
    )
    assert again.status_code == 409 and again.json()["error"]["code"] == "day_already_closed"
    assert client.get(f"{FIN}/cash", headers=h).json()["closed"] is True


def test_cash_from_the_owners_pocket_does_not_touch_the_drawer(client, ctx):
    h = ctx["owner"]
    _book(client, h, ctx["c1"], 7, "cash")  # ₹400 in the drawer
    assert _expense(client, h, 90_000, "shuttles", "cash", from_drawer=False).status_code == 201
    cash = client.get(f"{FIN}/cash", headers=h).json()
    assert cash["expenses_paise"] == 0 and cash["expected_paise"] == 40_000  # pocket money, drawer untouched
    assert client.get(f"{FIN}/summary", headers=h).json()["expenses_paise"] == 90_000  # still a real cost
    # ...and it can still be recorded after the day is closed, because it contradicts no count
    assert (
        client.post(f"{FIN}/closes", headers=h, json={"business_date": TODAY, "counted_cash_paise": 40_000}).status_code
        == 201
    )
    assert _expense(client, h, 10_000, "other", "cash", from_drawer=False).status_code == 201


def test_cash_expense_on_a_closed_day_is_refused(client, ctx):
    h = ctx["owner"]
    assert (
        client.post(f"{FIN}/closes", headers=h, json={"business_date": TODAY, "counted_cash_paise": 0}).status_code
        == 201
    )
    late = _expense(client, h, 20_000, "other", "cash")
    assert late.status_code == 409 and late.json()["error"]["code"] == "day_already_closed"
    # a non-cash expense doesn't contradict the count, so it still goes in
    assert _expense(client, h, 20_000, "other", "upi").status_code == 201


def test_owner_can_correct_a_count(client, ctx):
    h = ctx["owner"]
    client.post(f"{FIN}/closes", headers=h, json={"business_date": TODAY, "counted_cash_paise": 0})
    r = client.post(
        f"{FIN}/closes/{TODAY}/recount",
        headers=h,
        json={"counted_cash_paise": 30_000, "note": "Found notes in the box"},
    )
    assert r.status_code == 200 and r.json()["counted_cash_paise"] == 30_000 and r.json()["difference_paise"] == 30_000
    assert client.get(f"{FIN}/closes", headers=h).json()[0]["counted_cash_paise"] == 30_000


def test_expense_void_keeps_the_trail_and_leaves_the_total_right(client, ctx):
    h = ctx["owner"]
    e = _expense(client, h, 50_000, "other", "upi", payee="Wrong shop").json()
    assert client.get(f"{FIN}/summary", headers=h).json()["expenses_paise"] == 50_000
    v = client.post(f"{FIN}/expenses/{e['id']}/void", headers=h, json={"reason": "Entered twice"})
    assert v.status_code == 200 and v.json()["void_reason"] == "Entered twice"
    assert client.get(f"{FIN}/summary", headers=h).json()["expenses_paise"] == 0
    assert client.get(f"{FIN}/expenses", headers=h).json() == []
    kept = client.get(f"{FIN}/expenses?include_voided=true", headers=h).json()
    assert len(kept) == 1 and kept[0]["payee"] == "Wrong shop"
    assert client.post(f"{FIN}/expenses/{e['id']}/void", headers=h, json={"reason": "again"}).status_code == 409


def test_future_dates_and_bad_ranges_are_refused(client, ctx):
    h = ctx["owner"]
    assert _expense(client, h, 1_000, spent_on="2026-12-09").status_code == 422
    assert (
        client.post(
            f"{FIN}/closes", headers=h, json={"business_date": "2026-12-09", "counted_cash_paise": 0}
        ).status_code
        == 422
    )
    assert client.get(f"{FIN}/summary?start=2026-12-02&end=2026-12-01", headers=h).status_code == 422


def test_deposits_held_are_not_income(client, ctx, db):
    h = ctx["owner"]
    racket = client.post(
        f"{API}/rental-assets",
        headers=h,
        json={"code": "R-01", "name": "Yonex", "kind": "racket", "rate_paise": 5_000, "deposit_paise": 50_000},
    )
    assert racket.status_code == 201, racket.text
    out = client.post(
        f"{API}/rentals",
        headers=h,
        json={
            "asset_id": racket.json()["id"],
            "renter_name": "Asha",
            "phone": "9876543210",
            "deposit_paise": 50_000,
            "deposit_method": "cash",
            "payment_method": "cash",
        },
    )
    assert out.status_code == 201, out.text
    s = client.get(f"{FIN}/summary", headers=h).json()
    assert s["deposits_held_paise"] == 50_000
    assert s["sold_by_stream"].get("rentals") == 5_000  # only the hire fee is a sale


def test_reception_counts_cash_but_cannot_see_reports_or_add_expenses(client, ctx, db):
    make_staff(db, "reception", "desk@smashitup.in")
    db.commit()
    desk = auth(staff_token(client, "desk@smashitup.in", "Staff-Pass-2026!"))
    assert client.get(f"{FIN}/cash", headers=desk).status_code == 200
    assert (
        client.post(f"{FIN}/closes", headers=desk, json={"business_date": TODAY, "counted_cash_paise": 0}).status_code
        == 201
    )
    assert client.get(f"{FIN}/summary", headers=desk).status_code == 403
    assert _expense(client, desk, 1_000).status_code == 403
    assert client.get(f"{FIN}/export.csv", headers=desk).status_code == 403
    assert client.get(f"{FIN}/summary").status_code == 401


def test_csv_export_lists_money_in_and_out(client, ctx):
    h = ctx["owner"]
    _book(client, h, ctx["c1"], 7, "cash")
    _expense(client, h, 90_000, "shuttles", "cash", payee="Sports House")
    r = client.get(f"{FIN}/export.csv", headers=h)
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert "attachment" in r.headers["content-disposition"]
    lines = r.text.strip().splitlines()
    assert lines[0] == "Date,Type,Detail,Method,Amount (INR),Reference,Note"
    assert any(",Money in," in x and ",400.00," in x for x in lines)
    assert any(",Expense,shuttles,cash,-900.00,Sports House," in x for x in lines)

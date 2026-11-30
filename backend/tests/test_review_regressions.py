"""Regression tests for the independent review (21 probes). Each asserts the *correct* behaviour.

The reviewer's probes asserted the buggy behaviour (a passing probe confirmed a bug); these are the same
scenarios with the expectations fixed. Numbering follows the review report.
"""

import threading
import uuid
from datetime import UTC, datetime

import pytest
from pydantic import ValidationError
from sqlalchemy import func, select, text, update

from app.core import clock
from app.core.db import SessionLocal
from app.core.errors import AppError
from app.modules.audit.service import Actor
from app.modules.bookings import service as engine
from app.modules.bookings import workflows
from app.modules.bookings.models import Booking
from app.modules.commerce.models import Payment, Refund, Sale
from app.modules.facilities.models import Facility
from app.modules.facilities.policy import BookingPolicy, set_booking_policy
from app.modules.identity.models import Role, User, UserRole
from app.modules.identity.service import Principal, create_staff, update_staff
from tests.conftest import CSRF, OWNER_EMAIL, OWNER_PASSWORD, auth, customer_token, make_staff, staff_token
from tests.helpers import ist, venue

API = "/api/v1"
NOW = datetime(2026, 12, 1, 4, 30, tzinfo=UTC)  # Tue 10:00 IST
PEAK = 60_000  # Mon–Fri 17:00–23:00, ₹600/h


@pytest.fixture
def ctx(client, seeded):
    clock.freeze(NOW)
    owner = staff_token(client)
    courts = client.get(f"{API}/admin/courts", headers=auth(owner)).json()
    return {"owner": owner, "c1": courts[0]["id"], "c2": courts[1]["id"]}


def book(client, token, court_id, start, minutes=60, headers=None):
    return client.post(
        f"{API}/me/bookings",
        headers=auth(token) | (headers or {}),
        json={"court_id": court_id, "start_at": start.isoformat(), "duration_minutes": minutes},
    )


def simulate(client, order_id, outcome="success"):
    return client.post(f"{API}/dev/mock-gateway/orders/{order_id}/simulate", json={"outcome": outcome})


def block(client, token, court_id, start, end):
    return client.post(
        f"{API}/admin/court-blocks",
        headers=auth(token),
        json={"court_id": court_id, "start_at": start.isoformat(), "end_at": end.isoformat(), "reason": "maintenance"},
    )


def fresh(db, booking_id):
    b = db.get(Booking, uuid.UUID(booking_id))
    db.refresh(b)
    return b


def captured_total(db):
    return db.scalar(select(func.coalesce(func.sum(Payment.amount_paise), 0)).where(Payment.status == "captured"))


def refresh_with(client, token):
    client.cookies.clear()
    client.cookies.set("siu_rt_staff", token, path="/api/v1/auth")
    return client.post(f"{API}/auth/refresh", params={"audience": "staff"}, headers=CSRF)


def race(*jobs):
    """Run jobs at the same instant on separate sessions; return each outcome ("ok" or the AppError code)."""
    barrier = threading.Barrier(len(jobs))
    results: dict[int, str] = {}

    def run(i, job):
        with SessionLocal() as s:
            barrier.wait()
            try:
                job(s)
                s.commit()
                results[i] = "ok"
            except AppError as exc:
                s.rollback()
                results[i] = exc.code

    threads = [threading.Thread(target=run, args=(i, job)) for i, job in enumerate(jobs)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=30)
    assert len(results) == len(jobs), "a job hung (lock wait?)"
    return [results[i] for i in range(len(jobs))]


# --- critical: a lapsed hold must never be confirmed over a block / a past slot ---------------------------
def test_01_late_capture_on_unswept_hold_inside_new_block_is_refunded(client, ctx, db):
    token = customer_token(client)
    data = book(client, token, ctx["c1"], ist(2026, 12, 1, 18)).json()
    clock.advance(minutes=12)  # hold lapsed by time, still 'held' in the DB (not swept)
    assert block(client, ctx["owner"], ctx["c1"], ist(2026, 12, 1, 17), ist(2026, 12, 1, 20)).status_code == 201
    assert simulate(client, data["payment"]["checkout"]["order_id"]).json()["status"] == "processed"
    b = fresh(db, data["booking"]["id"])
    assert (b.status, b.payment_status) == ("expired", "refunded")
    assert db.scalar(select(func.count()).select_from(Refund).where(Refund.status == "processed")) == 1


def test_02_late_capture_on_swept_hold_inside_new_block_is_refunded(client, ctx, db):
    token = customer_token(client)
    data = book(client, token, ctx["c1"], ist(2026, 12, 1, 18)).json()
    clock.advance(minutes=12)
    assert client.post(f"{API}/admin/maintenance/expire-holds", headers=auth(ctx["owner"])).json()["expired_holds"] == 1
    assert block(client, ctx["owner"], ctx["c1"], ist(2026, 12, 1, 17), ist(2026, 12, 1, 20)).status_code == 201
    simulate(client, data["payment"]["checkout"]["order_id"])
    b = fresh(db, data["booking"]["id"])
    assert (b.status, b.payment_status) == ("expired", "refunded")


def test_03_counter_payment_on_lapsed_hold_inside_block_is_rejected_and_records_nothing(client, ctx, db):
    token = customer_token(client)
    data = book(client, token, ctx["c1"], ist(2026, 12, 1, 18)).json()
    clock.advance(minutes=12)
    assert block(client, ctx["owner"], ctx["c1"], ist(2026, 12, 1, 17), ist(2026, 12, 1, 20)).status_code == 201
    r = client.post(
        f"{API}/admin/bookings/{data['booking']['id']}/payments", headers=auth(ctx["owner"]), json={"method": "cash"}
    )
    assert r.status_code == 409 and r.json()["error"]["code"] == "hold_expired"
    assert fresh(db, data["booking"]["id"]).status != "confirmed"
    assert captured_total(db) == 0  # the whole request rolled back: no cash recorded for a lost slot


def test_03b_counter_payment_on_lapsed_but_free_hold_confirms(client, ctx, db):
    token = customer_token(client)
    data = book(client, token, ctx["c1"], ist(2026, 12, 1, 18)).json()
    clock.advance(minutes=12)  # lapsed, but nothing else took the slot: paying at the desk still works
    r = client.post(
        f"{API}/admin/bookings/{data['booking']['id']}/payments", headers=auth(ctx["owner"]), json={"method": "upi"}
    )
    assert r.status_code == 200, r.text
    assert (r.json()["status"], r.json()["payment_status"]) == ("confirmed", "paid")


def test_04_capture_after_the_session_ended_is_refunded_not_kept(client, ctx, db):
    token = customer_token(client)
    data = book(client, token, ctx["c1"], ist(2026, 12, 1, 10, 30)).json()  # 10:30–11:30, now 10:00
    clock.freeze(ist(2026, 12, 1, 12, 0))  # session over
    owner = staff_token(client)
    client.post(f"{API}/admin/maintenance/expire-holds", headers=auth(owner))
    simulate(client, data["payment"]["checkout"]["order_id"])
    clock.freeze(ist(2026, 12, 1, 12, 30))
    owner = staff_token(client)
    client.post(f"{API}/admin/maintenance/expire-holds", headers=auth(owner))
    b = fresh(db, data["booking"]["id"])
    assert (b.status, b.payment_status) == ("expired", "refunded")
    assert db.scalar(select(func.count()).select_from(Refund)) == 1


# --- money --------------------------------------------------------------------------------------------
def test_05_late_duplicate_capture_after_no_refund_cancel_refunds_only_the_duplicate(client, ctx, db):
    token = customer_token(client)
    data = book(client, token, ctx["c1"], ist(2026, 12, 1, 18)).json()
    first_order = data["payment"]["checkout"]["order_id"]
    retry = client.post(f"{API}/me/bookings/{data['booking']['id']}/payments", headers=auth(token)).json()
    simulate(client, retry["payment"]["checkout"]["order_id"])
    r = client.post(
        f"{API}/admin/bookings/{data['booking']['id']}/cancel",
        headers=auth(ctx["owner"]),
        json={"reason": "late cancel, no refund", "refund_mode": "none"},
    )
    assert r.status_code == 200 and r.json()["refunds"] == []
    simulate(client, first_order)  # abandoned first checkout captured late
    sale = db.scalar(select(Sale))
    db.refresh(sale)
    assert (sale.paid_paise, sale.refunded_paise) == (2 * PEAK, PEAK)  # the no-refund decision stands


def test_13_overpayment_refund_keeps_booking_paid_and_checkable_in(client, ctx, db):
    token = customer_token(client)
    data = book(client, token, ctx["c1"], ist(2026, 12, 1, 18)).json()
    first = data["payment"]["checkout"]["order_id"]
    retry = client.post(f"{API}/me/bookings/{data['booking']['id']}/payments", headers=auth(token)).json()
    simulate(client, retry["payment"]["checkout"]["order_id"])
    simulate(client, first)  # the "stuck" first UPI attempt succeeds later → duplicate refunded
    make_staff(db, "reception", "desk@smashitup.in")
    clock.freeze(ist(2026, 12, 1, 17, 45))
    desk = staff_token(client, "desk@smashitup.in", "Staff-Pass-2026!")
    b = client.get(f"{API}/admin/bookings/{data['booking']['id']}", headers=auth(desk)).json()
    assert (b["paid_paise"], b["balance_paise"], b["payment_status"]) == (PEAK, 0, "paid")
    r = client.post(f"{API}/admin/bookings/{data['booking']['id']}/check-in", headers=auth(desk), json={})
    assert r.status_code == 200 and r.json()["status"] == "checked_in"


def test_13b_check_in_follows_the_balance_not_the_status_label(client, ctx, db):
    from app.modules.audit.service import SYSTEM_ACTOR
    from app.modules.commerce import service as commerce
    from app.modules.facilities.policy import get_booking_policy

    created = client.post(
        f"{API}/admin/bookings",
        headers=auth(ctx["owner"]),
        json={
            "court_id": ctx["c1"],
            "start_at": ist(2026, 12, 1, 18).isoformat(),
            "duration_minutes": 60,
            "name": "Regular",
            "payment": {"method": "cash"},
        },
    ).json()
    booking = db.get(Booking, uuid.UUID(created["id"]))
    sale = commerce.lock_sale(db, booking.sale_id)
    policy = get_booking_policy(db, booking.facility_id)
    commerce.add_booking_adjustment(db, sale, booking, -10_000, policy=policy, reason="Goodwill")
    commerce.refund_sale(db, sale, 10_000, reason="goodwill", actor=SYSTEM_ACTOR)  # cash back, not yet handed over
    db.commit()
    b = client.get(f"{API}/admin/bookings/{created['id']}", headers=auth(ctx["owner"])).json()
    assert (b["payment_status"], b["balance_paise"], b["refund_pending_paise"]) == ("refund_pending", 0, 10_000)
    clock.freeze(ist(2026, 12, 1, 17, 45))
    owner = staff_token(client)
    r = client.post(f"{API}/admin/bookings/{created['id']}/check-in", headers=auth(owner), json={})
    assert r.status_code == 200 and r.json()["status"] == "checked_in"


def test_19_customer_cancel_of_counter_cash_booking_leaves_refund_pending_for_the_desk(client, ctx, db):
    r = client.post(
        f"{API}/admin/bookings",
        headers=auth(ctx["owner"]),
        json={
            "court_id": ctx["c1"],
            "start_at": ist(2026, 12, 2, 18).isoformat(),
            "duration_minutes": 60,
            "phone": "+919845012345",
            "name": "Ravi",
            "payment": {"method": "cash"},
        },
    )
    assert r.status_code == 201 and r.json()["payment_status"] == "paid"
    token = customer_token(client, "+919845012345", "Ravi")
    mine = client.get(f"{API}/me/bookings", headers=auth(token)).json()
    r = client.post(f"{API}/me/bookings/{mine[0]['id']}/cancel", headers=auth(token), json={})
    assert r.status_code == 200 and r.json()["refund_pending_paise"] == PEAK * 60 // 100  # 60 %: ≥ 24 h ahead
    assert (r.json()["payment_status"], r.json()["balance_paise"]) == ("refund_pending", 0)
    refund = db.scalar(select(Refund))
    payment = db.get(Payment, refund.payment_id)
    assert (payment.provider, payment.method, refund.status, refund.created_by_type) == (
        "manual",
        "cash",
        "pending",
        "customer",
    )
    pending = client.get(f"{API}/admin/refunds", headers=auth(ctx["owner"])).json()["items"]
    assert [p["id"] for p in pending] == [str(refund.id)] and pending[0]["can_settle"]


def test_19b_settle_is_scoped_to_the_venue_and_needs_payments_collect(client, ctx, db):
    r = client.post(
        f"{API}/admin/bookings",
        headers=auth(ctx["owner"]),
        json={
            "court_id": ctx["c1"],
            "start_at": ist(2026, 12, 2, 18).isoformat(),
            "duration_minutes": 60,
            "name": "Walk-in",
            "payment": {"method": "cash"},
        },
    ).json()
    cancelled = client.post(
        f"{API}/admin/bookings/{r['id']}/cancel",
        headers=auth(ctx["owner"]),
        json={"reason": "Rain", "refund_mode": "full"},
    ).json()
    refund_id = cancelled["refunds"][0]["id"]
    make_staff(db, "inventory_manager", "stock@smashitup.in")
    inv = staff_token(client, "stock@smashitup.in", "Staff-Pass-2026!")
    r = client.post(f"{API}/admin/refunds/{refund_id}/settle", headers=auth(inv), json={"method": "cash"})
    assert r.status_code == 403
    other = Facility(slug="branch-b", name="Branch B", timezone="Asia/Kolkata", currency="INR", country="IN")
    db.add(other)
    db.commit()
    r = client.post(
        f"{API}/admin/refunds/{refund_id}/settle",
        headers=auth(ctx["owner"]) | {"X-Facility": "branch-b"},
        json={"method": "cash"},
    )
    assert r.status_code == 404 and r.json()["error"]["code"] == "refund_not_found"


def test_20_late_capture_reconfirms_when_only_dead_holds_sit_on_the_slot(client, ctx, db):
    a = customer_token(client, "+919000000101", "A")
    first = book(client, a, ctx["c1"], ist(2026, 12, 1, 18)).json()
    clock.advance(minutes=11)  # A's hold lapsed
    b = customer_token(client, "+919000000102", "B")
    assert book(client, b, ctx["c1"], ist(2026, 12, 1, 18)).status_code == 201  # displaces A's dead hold
    clock.advance(minutes=11)  # B's hold lapsed too (unswept): the slot is free on read
    simulate(client, first["payment"]["checkout"]["order_id"])
    a = customer_token(client, "+919000000101", "A")
    mine = client.get(f"{API}/me/bookings/{first['booking']['id']}", headers=auth(a)).json()
    assert (mine["status"], mine["payment_status"]) == ("confirmed", "paid")


# --- booking engine -------------------------------------------------------------------------------------
def test_06_hold_limit_holds_under_concurrency_across_courts(seeded):
    clock.freeze(NOW)
    with SessionLocal() as s0:
        v = venue(s0)
        cust = v.customer(s0)
        s0.commit()
        facility_id, court1, court2, cust_id = v.facility.id, v.court1.id, v.court2.id, cust.id
        common = dict(duration_minutes=60, audience="customer", source="online", status="held")
        engine.create_booking(
            s0,
            v.facility,
            court_id=court1,
            start_at=ist(2026, 12, 1, 14),
            customer=cust,
            actor=Actor("customer", cust_id),
            **common,
        )
        s0.commit()  # one active hold; the limit is 2

    def hold(court_id):
        def job(s):
            engine.create_booking(
                s,
                s.get(Facility, facility_id),
                court_id=court_id,
                start_at=ist(2026, 12, 1, 18),
                customer=s.get(type(cust), cust_id),
                actor=Actor("customer", cust_id),
                **common,
            )

        return job

    outcomes = race(hold(court1), hold(court2))
    assert sorted(outcomes) == ["hold_limit_reached", "ok"]
    with SessionLocal() as s:
        assert s.scalar(select(func.count()).select_from(Booking).where(Booking.status == "held")) == 2


def test_10_staff_reschedule_keeps_the_agreed_price(client, ctx):
    created = client.post(
        f"{API}/admin/bookings",
        headers=auth(ctx["owner"]),
        json={
            "court_id": ctx["c1"],
            "start_at": ist(2026, 12, 1, 18).isoformat(),
            "duration_minutes": 60,
            "name": "Regular",
            "price_override_paise": 30_000,
            "payment": {"method": "cash"},
        },
    ).json()
    assert (created["total_paise"], created["payment_status"]) == (30_000, "paid")
    r = client.post(
        f"{API}/admin/bookings/{created['id']}/reschedule",
        headers=auth(ctx["owner"]),
        json={"start_at": ist(2026, 12, 1, 19).isoformat()},  # same Peak rate
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["total_paise"], body["discount_paise"], body["balance_paise"], body["payment_status"]) == (
        30_000,
        30_000,
        0,
        "paid",
    )
    # An explicit new agreed price is honoured (needs bookings.override; owners have it).
    r = client.post(
        f"{API}/admin/bookings/{created['id']}/reschedule",
        headers=auth(ctx["owner"]),
        json={"start_at": ist(2026, 12, 1, 20).isoformat(), "price_override_paise": 45_000},
    )
    assert r.status_code == 200 and (r.json()["total_paise"], r.json()["balance_paise"]) == (45_000, 15_000)


def test_10b_reception_cannot_set_a_price_when_rescheduling(client, ctx, db):
    created = client.post(
        f"{API}/admin/bookings",
        headers=auth(ctx["owner"]),
        json={"court_id": ctx["c1"], "start_at": ist(2026, 12, 1, 18).isoformat(), "duration_minutes": 60},
    ).json()
    make_staff(db, "reception", "desk@smashitup.in")
    desk = staff_token(client, "desk@smashitup.in", "Staff-Pass-2026!")
    r = client.post(
        f"{API}/admin/bookings/{created['id']}/reschedule",
        headers=auth(desk),
        json={"start_at": ist(2026, 12, 1, 19).isoformat(), "price_override_paise": 1},
    )
    assert r.status_code == 403 and r.json()["error"]["details"]["missing_permissions"] == ["bookings.override"]


def test_11_check_out_of_a_future_confirmed_booking_is_refused(client, ctx, db):
    make_staff(db, "reception", "desk2@smashitup.in")
    desk = staff_token(client, "desk2@smashitup.in", "Staff-Pass-2026!")
    token = customer_token(client)
    data = book(client, token, ctx["c1"], ist(2026, 12, 3, 18)).json()
    simulate(client, data["payment"]["checkout"]["order_id"])
    r = client.post(f"{API}/admin/bookings/{data['booking']['id']}/check-out", headers=auth(desk))
    assert r.status_code == 409 and r.json()["error"]["code"] == "invalid_state_transition"
    other = customer_token(client, "+919000000077", "Other")
    r = book(client, other, ctx["c1"], ist(2026, 12, 3, 18))
    assert r.status_code == 409 and r.json()["error"]["code"] == "slot_unavailable"  # slot still sold


def test_12_pricing_rule_with_inverted_validity_is_a_validation_error(client, ctx):
    r = client.post(
        f"{API}/admin/pricing-rules",
        headers=auth(ctx["owner"]),
        json={
            "name": "Promo",
            "days_of_week": [0],
            "start_minute": 360,
            "end_minute": 420,
            "rate_per_hour_paise": 100,
            "valid_from": "2026-12-10",
            "valid_to": "2026-12-01",
        },
    )
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"


def test_12b_unexpected_constraint_violation_is_a_409_not_a_500(client, ctx, db):
    # Bypass service validation on purpose: the DB constraint is the last line, and must surface as 409.
    from fastapi.testclient import TestClient

    from app.main import create_app

    c = TestClient(create_app(), raise_server_exceptions=False)
    rule = c.post(
        f"{API}/admin/pricing-rules",
        headers=auth(ctx["owner"]),
        json={"name": "Promo", "days_of_week": [0], "start_minute": 360, "end_minute": 420, "rate_per_hour_paise": 100},
    ).json()
    original = "valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to"
    db.execute(text("ALTER TABLE pricing_rules DROP CONSTRAINT ck_pricing_rules_validity"))
    db.execute(text("ALTER TABLE pricing_rules ADD CONSTRAINT ck_pricing_rules_validity CHECK (false) NOT VALID"))
    db.commit()
    try:
        r = c.patch(f"{API}/admin/pricing-rules/{rule['id']}", headers=auth(ctx["owner"]), json={"name": "Promo 2"})
        assert r.status_code == 409 and r.json()["error"]["code"] == "constraint_violation"
        assert r.json()["error"]["details"] == {"constraint": "ck_pricing_rules_validity"}
    finally:
        db.rollback()
        db.execute(text("ALTER TABLE pricing_rules DROP CONSTRAINT ck_pricing_rules_validity"))
        db.execute(text(f"ALTER TABLE pricing_rules ADD CONSTRAINT ck_pricing_rules_validity CHECK ({original})"))
        db.commit()


def test_14_customer_cannot_borrow_another_venues_policy(client, ctx, db):
    lenient = Facility(slug="lenient", name="Lenient", timezone="Asia/Kolkata", currency="INR", country="IN")
    db.add(lenient)
    db.flush()
    generous = BookingPolicy(cancellation_cutoff_minutes=0, refund_percent_before_cutoff=100)
    set_booking_policy(db, lenient.id, generous, user_id=None)
    db.commit()
    token = customer_token(client)
    data = book(client, token, ctx["c1"], ist(2026, 12, 1, 12)).json()  # starts in 2 h: no refund here
    simulate(client, data["payment"]["checkout"]["order_id"])
    bid = data["booking"]["id"]
    r = client.post(f"{API}/me/bookings/{bid}/cancel", headers=auth(token) | {"X-Facility": "lenient"}, json={})
    assert r.status_code == 404 and r.json()["error"]["code"] == "booking_not_found"
    assert fresh(db, bid).status == "confirmed"
    r = client.post(f"{API}/me/bookings/{bid}/cancel", headers=auth(token), json={})
    assert r.status_code == 200 and r.json()["status"] == "cancelled"
    assert db.scalar(select(func.count()).select_from(Refund)) == 0  # this venue's late-cancel rule applied


def test_21_locked_reselects_return_fresh_rows(seeded):
    clock.freeze(NOW)
    with SessionLocal() as s0, SessionLocal() as sx, SessionLocal() as sy:
        v = venue(s0)
        cust = v.customer(s0)
        b = engine.create_booking(
            s0,
            v.facility,
            court_id=v.court1.id,
            start_at=ist(2026, 12, 1, 18),
            duration_minutes=60,
            audience="customer",
            actor=Actor("customer", cust.id),
            source="online",
            status="held",
            customer=cust,
        )
        s0.commit()
        loaded = sx.scalar(select(Booking).where(Booking.id == b.id))  # cached in sx's identity map
        assert loaded.status == "held"
        sy.execute(update(Booking).where(Booking.id == b.id).values(status="expired"))  # e.g. the sweeper
        sy.commit()
        again = workflows.lock_booking(sx, b.id, with_court=True)
        assert again is loaded and again.status == "expired"
        assert engine.get_booking(sx, b.id, lock=True).status == "expired"
        sx.rollback()


# --- identity -------------------------------------------------------------------------------------------
def test_07_password_reset_revokes_existing_sessions(client, ctx, db):
    make_staff(db, "reception", "desk@smashitup.in")
    client.cookies.clear()
    r = client.post(f"{API}/auth/staff/login", json={"email": "desk@smashitup.in", "password": "Staff-Pass-2026!"})
    desk_access, rt = r.json()["access_token"], r.cookies.get("siu_rt_staff")
    desk_id = client.get(f"{API}/auth/me", headers=auth(desk_access)).json()["id"]
    r = client.patch(f"{API}/admin/staff/{desk_id}", headers=auth(ctx["owner"]), json={"password": "Brand-New-Pass-99"})
    assert r.status_code == 200
    r = client.get(f"{API}/admin/live", headers=auth(desk_access))
    assert r.status_code == 401 and r.json()["error"]["code"] == "session_invalid"
    assert refresh_with(client, rt).status_code == 401
    assert client.get(f"{API}/admin/live", headers=auth(ctx["owner"])).status_code == 200  # actor unaffected
    assert staff_token(client, "desk@smashitup.in", "Brand-New-Pass-99")


def test_08_staff_without_customers_view_never_see_full_phone_numbers(client, ctx, db):
    token = customer_token(client, "+919812345678", "Priya")
    book(client, token, ctx["c1"], ist(2026, 12, 1, 18))
    make_staff(db, "inventory_manager", "stock@smashitup.in")
    inv = staff_token(client, "stock@smashitup.in", "Staff-Pass-2026!")
    assert client.get(f"{API}/admin/customers", headers=auth(inv)).status_code == 403
    assert client.get(f"{API}/admin/bookings", params={"q": "98123"}, headers=auth(inv)).json()["items"] == []
    items = client.get(f"{API}/admin/bookings", headers=auth(inv)).json()["items"]
    assert items[0]["customer_phone"] is None and items[0]["customer_phone_masked"]
    assert "+919812345678" not in client.get(f"{API}/admin/bookings/{items[0]['id']}", headers=auth(inv)).text
    # Reception (customers.view) still finds bookings by phone and sees the number.
    make_staff(db, "reception", "desk@smashitup.in")
    desk = staff_token(client, "desk@smashitup.in", "Staff-Pass-2026!")
    found = client.get(f"{API}/admin/bookings", params={"q": "98123"}, headers=auth(desk)).json()["items"]
    assert found[0]["customer_phone"] == "+919812345678"


def test_09_venue_scoped_manager_grants_venue_scoped_roles_only(client, ctx, db):
    fac_b = Facility(slug="branch-b", name="Branch B", timezone="Asia/Kolkata", currency="INR", country="IN")
    db.add(fac_b)
    db.flush()
    mgr = create_staff(
        db, actor=None, email="mgr-b@x.in", full_name="Mgr B", password="Staff-Pass-2026!", role_codes=["manager"]
    )
    db.flush()
    db.execute(text("UPDATE user_roles SET facility_id = :f WHERE user_id = :u"), {"f": fac_b.id, "u": mgr.id})
    db.commit()
    tok_b = staff_token(client, "mgr-b@x.in", "Staff-Pass-2026!")
    assert client.get(f"{API}/admin/bookings", headers=auth(tok_b)).status_code == 403  # venue A is off-limits
    r = client.post(
        f"{API}/admin/staff",
        headers=auth(tok_b) | {"X-Facility": "branch-b"},
        json={"email": "plant@x.in", "full_name": "Plant", "password": "Plant-Pass-2026!", "roles": ["reception"]},
    )
    assert r.status_code == 201, r.text
    grant = db.scalar(select(UserRole).join(User, User.id == UserRole.user_id).where(User.email == "plant@x.in"))
    assert grant.facility_id == fac_b.id
    plant = staff_token(client, "plant@x.in", "Plant-Pass-2026!")
    assert client.get(f"{API}/admin/bookings", headers=auth(plant)).status_code == 403
    assert client.get(f"{API}/admin/bookings", headers=auth(plant) | {"X-Facility": "branch-b"}).status_code == 200
    # ...and cannot touch accounts that hold global roles (managed centrally).
    make_staff(db, "reception", "global-desk@smashitup.in")
    desk_id = db.scalar(select(User.id).where(User.email == "global-desk@smashitup.in"))
    r = client.patch(
        f"{API}/admin/staff/{desk_id}", headers=auth(tok_b) | {"X-Facility": "branch-b"}, json={"full_name": "x"}
    )
    assert r.status_code == 403 and r.json()["error"]["code"] == "global_account"


def test_15_replaying_any_superseded_refresh_token_revokes_the_session(client, ctx):
    client.cookies.clear()
    r = client.post(f"{API}/auth/staff/login", json={"email": OWNER_EMAIL, "password": OWNER_PASSWORD})
    rt0 = r.cookies.get("siu_rt_staff")
    clock.advance(seconds=60)
    rt1 = refresh_with(client, rt0).cookies.get("siu_rt_staff")
    clock.advance(seconds=60)
    rt2 = refresh_with(client, rt1).cookies.get("siu_rt_staff")
    clock.advance(seconds=60)
    stolen = refresh_with(client, rt0)  # a copy of the oldest token comes back
    assert stolen.status_code == 401 and stolen.json()["error"]["code"] == "session_invalid"
    assert refresh_with(client, rt2).status_code == 401  # whole session revoked


def test_15b_forged_refresh_tokens_cannot_revoke_a_session(client, ctx):
    client.cookies.clear()
    r = client.post(f"{API}/auth/staff/login", json={"email": OWNER_EMAIL, "password": OWNER_PASSWORD})
    rt0 = r.cookies.get("siu_rt_staff")
    sid, _gen, mac = rt0.split(".")
    for forged in (f"{sid}.0.{'0' * len(mac)}", f"{sid}.5.{mac}", f"{sid}.0", "garbage"):
        assert refresh_with(client, forged).status_code == 401
    assert refresh_with(client, rt0).status_code == 200  # the genuine session is untouched


def test_16_lockout_answer_is_indistinguishable_from_a_wrong_password(client, ctx):
    for _ in range(5):
        client.post(f"{API}/auth/staff/login", json={"email": OWNER_EMAIL, "password": "wrong-password"})
    known = client.post(f"{API}/auth/staff/login", json={"email": OWNER_EMAIL, "password": OWNER_PASSWORD})
    unknown = client.post(f"{API}/auth/staff/login", json={"email": "nobody@x.in", "password": "wrong-password"})
    assert known.status_code == unknown.status_code == 401
    assert known.json() == unknown.json()


def test_17_staging_refuses_dev_conveniences_and_default_secrets():
    from app.core.config import Settings

    with pytest.raises(ValidationError):
        Settings(app_env="staging", otp_dev_echo=True, _env_file=None)
    strong = {
        "jwt_secret": "j" * 40,
        "otp_secret": "o" * 40,
        "link_signing_secret": "l" * 40,
        "mock_webhook_secret": "m" * 40,
    }
    s = Settings(
        app_env="staging",
        otp_dev_echo=False,
        cookie_secure=True,
        online_booking_enabled=False,
        _env_file=None,
        **strong,
    )
    assert not s.dev_routes_enabled and not s.otp_echo_enabled
    with pytest.raises(ValidationError):  # mock webhooks signed with a weak secret would be free bookings
        Settings(
            app_env="staging",
            cookie_secure=True,
            online_booking_enabled=False,
            _env_file=None,
            **(strong | {"mock_webhook_secret": "x"}),
        )


def test_18_two_owners_demoting_each_other_concurrently_leave_one_owner(seeded):
    with SessionLocal() as s0:
        b = create_staff(
            s0, actor=None, email="owner2@x.in", full_name="O2", password="Owner2-Pass-2026", role_codes=["owner"]
        )
        s0.commit()
        a = s0.scalar(select(User).where(User.email == OWNER_EMAIL))
        a_id, b_id = a.id, b.id
    pa = Principal(type="user", id=a_id, session_id=uuid.uuid4(), roles=("owner",))
    pb = Principal(type="user", id=b_id, session_id=uuid.uuid4(), roles=("owner",))
    outcomes = race(
        lambda s: update_staff(s, actor=pa, user_id=b_id, role_codes=["manager"]),
        lambda s: update_staff(s, actor=pb, user_id=a_id, role_codes=["manager"]),
    )
    assert sorted(outcomes) == ["last_owner", "ok"]
    with SessionLocal() as s:
        owners = s.scalar(
            select(func.count())
            .select_from(UserRole)
            .join(Role, Role.id == UserRole.role_id)
            .where(Role.code == "owner")
        )
        assert owners == 1


# --- CodeRabbit review of PR #1 -----------------------------------------------------------------------
def test_cr_audit_log_is_scoped_to_the_venue(client, ctx, db):
    fac_b = Facility(slug="branch-b", name="Branch B", timezone="Asia/Kolkata", currency="INR", country="IN")
    db.add(fac_b)
    db.flush()
    mgr = create_staff(
        db, actor=None, email="mgr-b@x.in", full_name="Mgr B", password="Staff-Pass-2026!", role_codes=["manager"]
    )
    db.flush()
    db.execute(text("UPDATE user_roles SET facility_id = :f WHERE user_id = :u"), {"f": fac_b.id, "u": mgr.id})
    db.commit()
    book(client, customer_token(client), ctx["c1"], ist(2026, 12, 1, 18))  # venue A activity
    tok_b = staff_token(client, "mgr-b@x.in", "Staff-Pass-2026!")
    items = client.get(f"{API}/admin/audit-logs", headers=auth(tok_b) | {"X-Facility": "branch-b"}).json()["items"]
    assert items == []
    assert client.get(f"{API}/admin/audit-logs", headers=auth(ctx["owner"])).json()["total"] > 0  # global owner


def test_cr_venue_manager_cannot_touch_another_venues_staff(client, ctx, db):
    fac_b = Facility(slug="branch-b", name="Branch B", timezone="Asia/Kolkata", currency="INR", country="IN")
    db.add(fac_b)
    db.flush()
    venue_a = db.scalar(select(Facility).where(Facility.slug == "smash-it-up"))
    mgr = create_staff(
        db, actor=None, email="mgr-b@x.in", full_name="Mgr B", password="Staff-Pass-2026!", role_codes=["manager"]
    )
    desk = create_staff(
        db, actor=None, email="desk-a@x.in", full_name="Desk A", password="Staff-Pass-2026!", role_codes=["reception"]
    )
    db.flush()
    db.execute(text("UPDATE user_roles SET facility_id = :f WHERE user_id = :u"), {"f": fac_b.id, "u": mgr.id})
    db.execute(text("UPDATE user_roles SET facility_id = :f WHERE user_id = :u"), {"f": venue_a.id, "u": desk.id})
    db.commit()
    tok_b = staff_token(client, "mgr-b@x.in", "Staff-Pass-2026!")
    r = client.patch(
        f"{API}/admin/staff/{desk.id}",
        headers=auth(tok_b) | {"X-Facility": "branch-b"},
        json={"password": "Taken-Over-2026!"},
    )
    assert r.status_code == 403 and r.json()["error"]["code"] == "outside_scope"


def test_cr_part_payment_on_a_lapsed_hold_is_refused(client, ctx, db):
    data = book(client, customer_token(client), ctx["c1"], ist(2026, 12, 1, 18)).json()
    bid = data["booking"]["id"]
    r = client.post(
        f"{API}/admin/bookings/{bid}/payments", headers=auth(ctx["owner"]), json={"method": "cash", "amount_paise": 100}
    )
    assert r.status_code == 200  # live hold: part-payments are fine
    clock.advance(minutes=12)
    owner = staff_token(client)
    r = client.post(
        f"{API}/admin/bookings/{bid}/payments", headers=auth(owner), json={"method": "cash", "amount_paise": 100}
    )
    assert r.status_code == 409 and r.json()["error"]["code"] == "hold_expired"


def test_cr_partial_capture_on_a_lapsed_hold_is_refunded(client, ctx, db):
    data = book(client, customer_token(client), ctx["c1"], ist(2026, 12, 1, 18)).json()
    bid, order = data["booking"]["id"], data["payment"]["checkout"]["order_id"]
    r = client.post(  # staff reprice: the old checkout amount no longer covers the total
        f"{API}/admin/bookings/{bid}/reschedule",
        headers=auth(ctx["owner"]),
        json={"start_at": ist(2026, 12, 1, 19).isoformat(), "price_override_paise": 70_000},
    )
    assert r.status_code == 200, r.text
    clock.advance(minutes=12)
    simulate(client, order)  # the stale checkout is captured anyway
    b = fresh(db, bid)
    assert (b.status, b.payment_status) == ("expired", "refunded")


def test_cr_booking_key_works_as_a_header(client, ctx, db):
    token = customer_token(client)
    data = book(client, token, ctx["c1"], ist(2026, 12, 1, 18)).json()
    simulate(client, data["payment"]["checkout"]["order_id"])
    view_url = client.get(f"{API}/me/bookings/{data['booking']['id']}", headers=auth(token)).json()["view_url"]
    ref, key = view_url.split("/booking/")[1].split("?k=")
    r = client.get(f"{API}/public/bookings/{ref}", headers={"X-Booking-Key": key})
    assert r.status_code == 200 and r.json()["reference"] == ref
    assert client.get(f"{API}/public/bookings/{ref}/qr.svg", headers={"X-Booking-Key": key}).status_code == 200
    assert client.get(f"{API}/public/bookings/{ref}", headers={"X-Booking-Key": "nope"}).status_code == 404


def test_cr_unhandled_errors_keep_the_request_id():
    from fastapi.testclient import TestClient

    from app.main import create_app

    app = create_app()

    @app.get("/boom")
    def boom():
        raise RuntimeError("kaboom")

    r = TestClient(app, raise_server_exceptions=False).get("/boom")
    assert r.status_code == 500 and r.headers.get("x-request-id")  # was missing before the fix
    assert r.headers.get("x-content-type-options") == "nosniff"

"""Phase 5: products + stock ledger, counter sales and returns, equipment rentals (real PostgreSQL)."""

import uuid

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.exc import DBAPIError

from app.modules.audit.service import SYSTEM_ACTOR
from app.modules.facilities.models import Facility
from app.modules.inventory import service
from app.modules.inventory.models import Product, StockMovement
from tests.conftest import auth, make_staff, staff_token
from tests.test_review_regressions import race

API = "/api/v1/admin"


@pytest.fixture
def owner(client, seeded_venue):
    return auth(staff_token(client))


def _product(client, h, sku="SH-350", name="Mavis 350 (tube of 6)", price=90_000, qty=10, **extra):
    body = {
        "sku": sku,
        "name": name,
        "category": "shuttles",
        "price_paise": price,
        "cost_paise": 70_000,
        "opening_qty": qty,
        "reorder_level": 3,
        **extra,
    }
    r = client.post(f"{API}/products", json=body, headers=h)
    assert r.status_code == 201, r.text
    return r.json()


def _ledger_matches(db, product_id) -> bool:
    db.expire_all()
    p = db.get(Product, product_id)
    total = db.scalar(
        select(func.coalesce(func.sum(StockMovement.quantity_delta), 0)).where(StockMovement.product_id == p.id)
    )
    last = db.scalar(
        select(StockMovement.balance_after)
        .where(StockMovement.product_id == p.id)
        .order_by(StockMovement.created_at.desc())
        .limit(1)
    )
    return total == p.stock_qty and (last is None or last == p.stock_qty)


# --- stock ----------------------------------------------------------------------------------------------
def test_stock_ledger_follows_every_change(client, owner, db):
    p = _product(client, owner, qty=10)
    assert p["stock_qty"] == 10 and p["low_stock"] is False
    r = client.post(
        f"{API}/products/{p['id']}/receive",
        json={"quantity": 12, "unit_cost_paise": 72_000, "note": "Bill 431"},
        headers=owner,
    )
    assert r.json()["stock_qty"] == 22 and r.json()["cost_paise"] == 72_000
    r = client.post(f"{API}/products/{p['id']}/count", json={"counted": 20, "reason": "Monthly count"}, headers=owner)
    assert r.json()["stock_qty"] == 20
    r = client.post(
        f"{API}/products/{p['id']}/write-off", json={"quantity": 18, "reason": "Feathers broken"}, headers=owner
    )
    assert r.json()["stock_qty"] == 2 and r.json()["low_stock"] is True
    r = client.post(f"{API}/products/{p['id']}/write-off", json={"quantity": 5, "reason": "x?"}, headers=owner)
    assert r.status_code == 409 and r.json()["error"]["code"] == "insufficient_stock"
    kinds = [
        m["kind"] for m in client.get(f"{API}/stock-movements", params={"product_id": p["id"]}, headers=owner).json()
    ]
    assert sorted(kinds) == ["count", "damaged", "opening", "purchase"]
    assert _ledger_matches(db, p["id"])
    assert (
        client.post(f"{API}/products", json={"sku": "sh-350", "name": "Dup", "price_paise": 1}, headers=owner).json()[
            "error"
        ]["code"]
        == "sku_taken"
    )


def test_stock_ledger_is_append_only(client, owner, db):
    p = _product(client, owner)
    with pytest.raises(DBAPIError):
        db.execute(text("UPDATE stock_movements SET quantity_delta = 999 WHERE product_id = :p"), {"p": p["id"]})
    db.rollback()


def test_stock_can_never_go_negative_in_the_database(client, owner, db):
    p = _product(client, owner, qty=1)
    with pytest.raises(DBAPIError):
        db.execute(text("UPDATE products SET stock_qty = -1 WHERE id = :p"), {"p": p["id"]})
    db.rollback()


# --- counter sales --------------------------------------------------------------------------------------
def test_sell_pay_and_return(client, owner, db):
    shuttles = _product(client, owner, qty=5)
    water = _product(client, owner, sku="WATER", name="Water 1L", price=2_000, qty=24)
    r = client.post(
        f"{API}/pos/sales",
        json={
            "lines": [{"product_id": shuttles["id"], "quantity": 2}, {"product_id": water["id"], "quantity": 3}],
            "payment_method": "upi",
            "phone": "98765 43210",
            "name": "Asha",
        },
        headers={**owner, "Idempotency-Key": "pos-sale-0001"},
    )
    assert r.status_code == 201, r.text
    sale = r.json()
    assert sale["total_paise"] == 2 * 90_000 + 3 * 2_000 and sale["status"] == "paid" and sale["balance_due_paise"] == 0
    assert sale["customer_name"] == "Asha" and sale["tax_paise"] > 0
    # Same Idempotency-Key → same sale, stock taken once.
    again = client.post(
        f"{API}/pos/sales",
        json={
            "lines": [{"product_id": shuttles["id"], "quantity": 2}, {"product_id": water["id"], "quantity": 3}],
            "payment_method": "upi",
            "phone": "98765 43210",
            "name": "Asha",
        },
        headers={**owner, "Idempotency-Key": "pos-sale-0001"},
    )
    assert again.json()["id"] == sale["id"]
    assert client.get(f"{API}/products", headers=owner).json()[0]["stock_qty"] in (3, 21)
    # Return one tube: restocked, bill reduced, cash handed back and recorded as settled.
    r = client.post(
        f"{API}/pos/sales/{sale['id']}/returns",
        json={
            "lines": [{"product_id": shuttles["id"], "quantity": 1}],
            "refund_method": "cash",
            "reason": "Wrong speed",
        },
        headers=owner,
    )
    assert r.status_code == 200, r.text
    back = r.json()
    assert back["total_paise"] == 90_000 + 6_000 and back["refunded_paise"] == 90_000 and back["status"] == "paid"
    assert back["returnable"][shuttles["id"]] == 1
    r = client.post(
        f"{API}/pos/sales/{sale['id']}/returns",
        json={"lines": [{"product_id": shuttles["id"], "quantity": 2}], "refund_method": "cash", "reason": "again"},
        headers=owner,
    )
    assert r.status_code == 409 and r.json()["error"]["code"] == "return_exceeds_sale"
    assert _ledger_matches(db, shuttles["id"]) and db.get(Product, shuttles["id"]).stock_qty == 4


def test_pay_later_then_collect(client, owner):
    p = _product(client, owner, qty=3)
    sale = client.post(
        f"{API}/pos/sales", json={"lines": [{"product_id": p["id"], "quantity": 1}]}, headers=owner
    ).json()
    assert sale["status"] == "open" and sale["balance_due_paise"] == 90_000
    assert [s["id"] for s in client.get(f"{API}/pos/sales", params={"unpaid": True}, headers=owner).json()] == [
        sale["id"]
    ]
    r = client.post(f"{API}/pos/sales/{sale['id']}/payments", json={"method": "cash"}, headers=owner)
    assert r.json()["status"] == "paid"
    assert client.get(f"{API}/pos/sales", params={"unpaid": True}, headers=owner).json() == []
    # Returning an unpaid-then-paid item without saying how money goes back is refused.
    r = client.post(
        f"{API}/pos/sales/{sale['id']}/returns",
        json={"lines": [{"product_id": p["id"], "quantity": 1}], "reason": "no"},
        headers=owner,
    )
    assert r.json()["error"]["code"] == "refund_method_required"


def test_cannot_oversell_or_sell_inactive(client, owner):
    p = _product(client, owner, qty=1)
    r = client.post(f"{API}/pos/sales", json={"lines": [{"product_id": p["id"], "quantity": 2}]}, headers=owner)
    assert r.status_code == 409 and r.json()["error"]["code"] == "insufficient_stock"
    client.patch(f"{API}/products/{p['id']}", json={"is_active": False}, headers=owner)
    r = client.post(f"{API}/pos/sales", json={"lines": [{"product_id": p["id"], "quantity": 1}]}, headers=owner)
    assert r.json()["error"]["code"] == "product_inactive"


def test_last_unit_sold_once_under_concurrency(client, owner, db):
    p = _product(client, owner, qty=1)
    facility = db.scalar(select(Facility))

    def sell(s):
        service.create_counter_sale(
            s, s.get(Facility, facility.id), SYSTEM_ACTOR, lines=[(uuid.UUID(p["id"]), 1)], payment_method="cash"
        )

    assert sorted(race(sell, sell)) == ["insufficient_stock", "ok"]
    assert db.get(Product, p["id"]).stock_qty == 0 and _ledger_matches(db, p["id"])


def test_untracked_products_sell_freely(client, owner):
    p = _product(client, owner, sku="COACH", name="Coaching tip jar", price=5_000, qty=0, track_stock=False)
    sale = client.post(
        f"{API}/pos/sales",
        json={"lines": [{"product_id": p["id"], "quantity": 7}], "payment_method": "cash"},
        headers=owner,
    ).json()
    assert sale["total_paise"] == 35_000
    r = client.post(
        f"{API}/pos/sales/{sale['id']}/returns",
        json={"lines": [{"product_id": p["id"], "quantity": 2}], "refund_method": "cash", "reason": "Over-rung"},
        headers=owner,
    )
    assert r.json()["total_paise"] == 25_000 and r.json()["returnable"][p["id"]] == 5


# --- permissions ----------------------------------------------------------------------------------------
def test_reception_sells_and_rents_but_does_not_manage_stock_or_refund(client, owner, db):
    p = _product(client, owner, qty=4)
    make_staff(db, "reception", "desk@smash.test")
    desk = auth(staff_token(client, "desk@smash.test", "Staff-Pass-2026!"))
    assert (
        client.post(f"{API}/products", json={"sku": "X1", "name": "x", "price_paise": 1}, headers=desk).status_code
        == 403
    )
    assert client.post(f"{API}/products/{p['id']}/receive", json={"quantity": 1}, headers=desk).status_code == 403
    sale = client.post(
        f"{API}/pos/sales",
        json={"lines": [{"product_id": p["id"], "quantity": 1}], "payment_method": "cash"},
        headers=desk,
    )
    assert sale.status_code == 201
    r = client.post(
        f"{API}/pos/sales/{sale.json()['id']}/returns",
        json={"lines": [{"product_id": p["id"], "quantity": 1}], "refund_method": "cash", "reason": "x?"},
        headers=desk,
    )
    assert r.status_code == 403
    make_staff(db, "inventory_manager", "stock@smash.test")
    stock = auth(staff_token(client, "stock@smash.test", "Staff-Pass-2026!"))
    assert client.post(f"{API}/products/{p['id']}/receive", json={"quantity": 2}, headers=stock).status_code == 200
    assert (
        client.post(
            f"{API}/pos/sales", json={"lines": [{"product_id": p["id"], "quantity": 1}]}, headers=stock
        ).status_code
        == 403
    )


# --- rentals --------------------------------------------------------------------------------------------
def _asset(client, h, code="R-01", rate=5_000, deposit=50_000):
    r = client.post(
        f"{API}/rental-assets",
        json={"code": code, "name": "Yonex Nanoflare", "kind": "racket", "rate_paise": rate, "deposit_paise": deposit},
        headers=h,
    )
    assert r.status_code == 201, r.text
    return r.json()


def test_rental_with_deposit_and_damage(client, owner):
    a = _asset(client, owner)
    r = client.post(
        f"{API}/rentals",
        json={"asset_id": a["id"], "renter_name": "Ravi", "deposit_method": "cash", "payment_method": "cash"},
        headers=owner,
    )
    assert r.status_code == 201, r.text
    rental = r.json()
    assert (
        rental["asset"]["status"] == "rented"
        and rental["deposit_status"] == "held"
        and rental["balance_due_paise"] == 0
    )
    r = client.post(f"{API}/rentals", json={"asset_id": a["id"], "renter_name": "Someone else"}, headers=owner)
    assert r.status_code == 409 and r.json()["error"]["code"] == "asset_unavailable"
    r = client.post(
        f"{API}/rentals/{rental['id']}/return",
        json={"condition": "damaged", "extra_charge_paise": 30_000, "note": "Cracked frame"},
        headers=owner,
    )
    assert r.status_code == 200, r.text
    done = r.json()
    assert done["deposit_back_paise"] == 20_000 and done["deposit_status"] == "kept" and done["balance_due_paise"] == 0
    assert done["asset"]["status"] == "damaged" and done["status"] == "returned"
    assert (
        client.post(f"{API}/rentals/{rental['id']}/return", json={}, headers=owner).json()["error"]["code"]
        == "rental_closed"
    )
    assert client.get(f"{API}/rentals", headers=owner).json() == []


def test_deposit_requires_method_and_clean_return_gives_it_back(client, owner):
    a = _asset(client, owner)
    r = client.post(f"{API}/rentals", json={"asset_id": a["id"], "renter_name": "Ravi"}, headers=owner)
    assert r.json()["error"]["code"] == "deposit_method_required"
    rental = client.post(
        f"{API}/rentals", json={"asset_id": a["id"], "renter_name": "Ravi", "deposit_method": "upi"}, headers=owner
    ).json()
    assert rental["balance_due_paise"] == 5_000  # fee not yet paid
    done = client.post(f"{API}/rentals/{rental['id']}/return", json={"condition": "ok"}, headers=owner).json()
    # The unpaid fee is taken from the deposit; the rest goes back.
    assert (
        done["deposit_back_paise"] == 45_000
        and done["balance_due_paise"] == 0
        and done["asset"]["status"] == "available"
    )


def test_same_racket_cannot_go_out_twice_concurrently(client, owner, db):
    a = _asset(client, owner, deposit=0)
    facility = db.scalar(select(Facility))

    def rent(s):
        service.checkout_rental(
            s, s.get(Facility, facility.id), SYSTEM_ACTOR, asset_id=uuid.UUID(a["id"]), renter_name="P"
        )

    assert sorted(race(rent, rent)) == ["asset_unavailable", "ok"]


def test_lost_equipment_retires_asset(client, owner):
    a = _asset(client, owner, deposit=0)
    rental = client.post(
        f"{API}/rentals", json={"asset_id": a["id"], "renter_name": "P", "payment_method": "cash"}, headers=owner
    ).json()
    done = client.post(
        f"{API}/rentals/{rental['id']}/return",
        json={"condition": "lost", "extra_charge_paise": 150_000, "payment_method": "upi"},
        headers=owner,
    ).json()
    assert done["status"] == "lost" and done["asset"]["status"] == "retired" and done["balance_due_paise"] == 0
    assert all(x["id"] != a["id"] for x in client.get(f"{API}/rental-assets", headers=owner).json())


def test_rented_asset_status_only_changes_via_return(client, owner):
    a = _asset(client, owner, deposit=0)
    client.post(f"{API}/rentals", json={"asset_id": a["id"], "renter_name": "P"}, headers=owner)
    r = client.post(f"{API}/rental-assets/{a['id']}/actions", json={"action": "damaged"}, headers=owner)
    assert r.json()["error"]["code"] == "asset_rented"


# --- equipment register ---------------------------------------------------------------------------------
def test_bulk_add_and_store_room_counts(client, owner):
    r = client.post(
        f"{API}/rental-assets/bulk",
        json={
            "prefix": "r-",
            "start": 1,
            "count": 10,
            "name": "Yonex Arcsaber",
            "rate_paise": 5_000,
            "deposit_paise": 50_000,
            "purchase_cost_paise": 250_000,
        },
        headers=owner,
    )
    assert r.status_code == 201, r.text
    codes = [a["code"] for a in r.json()]
    assert codes[0] == "R-01" and codes[-1] == "R-10"
    again = client.post(
        f"{API}/rental-assets/bulk", json={"prefix": "R-", "start": 10, "count": 2, "name": "x"}, headers=owner
    )
    assert again.status_code == 409 and again.json()["error"]["details"]["codes"] == ["R-10"]
    net = client.post(
        f"{API}/rental-assets",
        json={"code": "NET-1", "name": "Court 1 net", "kind": "net", "rate_paise": 0, "for_rent": False},
        headers=owner,
    ).json()
    r = client.post(f"{API}/rentals", json={"asset_id": net["id"], "renter_name": "P"}, headers=owner)
    assert r.json()["error"]["code"] == "asset_not_for_rent"
    ids = {a["code"]: a["id"] for a in client.get(f"{API}/rental-assets", headers=owner).json()}
    client.post(
        f"{API}/rentals", json={"asset_id": ids["R-01"], "renter_name": "P", "deposit_method": "cash"}, headers=owner
    )
    client.post(
        f"{API}/rental-assets/{ids['R-02']}/actions",
        json={"action": "damaged", "note": "String snapped"},
        headers=owner,
    )
    client.post(
        f"{API}/rental-assets/{ids['R-03']}/actions",
        json={"action": "sent_for_repair", "note": "Grommets", "cost_paise": 15_000},
        headers=owner,
    )
    eq = {
        (e["kind"], e["status"]): e["count"]
        for e in client.get(f"{API}/inventory/summary", headers=owner).json()["equipment"]
    }
    assert eq == {
        ("racket", "available"): 7,
        ("racket", "rented"): 1,
        ("racket", "damaged"): 1,
        ("racket", "in_repair"): 1,
        ("net", "available"): 1,
    }


def test_damage_repair_restring_history_and_costs(client, owner):
    a = _asset(client, owner, deposit=0)
    act = lambda body: client.post(f"{API}/rental-assets/{a['id']}/actions", json=body, headers=owner)  # noqa: E731
    assert act({"action": "repaired"}).json()["error"]["code"] == "invalid_asset_transition"
    assert act({"action": "damaged", "note": "Frame crack"}).json()["status"] == "damaged"
    assert act({"action": "sent_for_repair", "cost_paise": 0}).json()["status"] == "in_repair"
    assert act({"action": "repaired", "cost_paise": 40_000, "note": "Frame glued"}).json()["status"] == "available"
    # Three rentals, then a restring resets the "rentals since service" counter.
    for _ in range(3):
        rental = client.post(f"{API}/rentals", json={"asset_id": a["id"], "renter_name": "P"}, headers=owner).json()
        client.post(
            f"{API}/rentals/{rental['id']}/return", json={"condition": "ok", "payment_method": "cash"}, headers=owner
        )
    listed = next(x for x in client.get(f"{API}/rental-assets", headers=owner).json() if x["id"] == a["id"])
    assert listed["times_rented"] == 3 and listed["rentals_since_service"] == 3
    restrung = act({"action": "restrung", "cost_paise": 35_000, "note": "BG65 @ 24 lbs"}).json()
    assert restrung["times_rented"] == 3 and restrung["rentals_since_service"] == 0
    kinds = [e["kind"] for e in client.get(f"{API}/rental-assets/{a['id']}/history", headers=owner).json()]
    assert kinds == ["restrung", "repaired", "sent_for_repair", "damaged", "added"]
    s = client.get(f"{API}/inventory/summary", headers=owner).json()
    assert s["damaged_this_month"] == 1 and s["repair_cost_this_month_paise"] == 75_000
    assert act({"action": "retired", "note": "Too old"}).json()["status"] == "retired"
    assert act({"action": "back_in_service"}).json()["status"] == "available"


def test_returned_damaged_shows_in_history_and_reception_limits(client, owner, db):
    a = _asset(client, owner, deposit=0)
    rental = client.post(
        f"{API}/rentals", json={"asset_id": a["id"], "renter_name": "Kiran", "payment_method": "cash"}, headers=owner
    ).json()
    client.post(
        f"{API}/rentals/{rental['id']}/return", json={"condition": "damaged", "note": "Bent shaft"}, headers=owner
    )
    hist = client.get(f"{API}/rental-assets/{a['id']}/history", headers=owner).json()
    assert hist[0]["kind"] == "damaged" and hist[0]["rental_id"] == rental["id"] and hist[0]["note"] == "Bent shaft"
    make_staff(db, "reception", "desk2@smash.test")
    desk = auth(staff_token(client, "desk2@smash.test", "Staff-Pass-2026!"))
    assert (
        client.post(
            f"{API}/rental-assets/{a['id']}/actions", json={"action": "note", "note": "Left in locker"}, headers=desk
        ).status_code
        == 200
    )
    assert (
        client.post(f"{API}/rental-assets/{a['id']}/actions", json={"action": "repaired"}, headers=desk).status_code
        == 403
    )
    with pytest.raises(DBAPIError):
        db.execute(text("DELETE FROM asset_events WHERE asset_id = :a"), {"a": a["id"]})
    db.rollback()


def test_damaged_stock_this_month(client, owner):
    p = _product(client, owner, qty=20)
    client.post(f"{API}/products/{p['id']}/write-off", json={"quantity": 3, "reason": "Broken feathers"}, headers=owner)
    s = client.get(f"{API}/inventory/summary", headers=owner).json()
    assert s["write_offs_this_month"] == [{"name": p["name"], "quantity": 3, "cost_paise": 210_000}]


def test_summary(client, owner):
    p = _product(client, owner, qty=4)
    client.post(
        f"{API}/pos/sales",
        json={"lines": [{"product_id": p["id"], "quantity": 2}], "payment_method": "cash"},
        headers=owner,
    )
    a = _asset(client, owner, deposit=50_000)
    client.post(
        f"{API}/rentals",
        json={"asset_id": a["id"], "renter_name": "P", "deposit_method": "cash", "payment_method": "cash"},
        headers=owner,
    )
    s = client.get(f"{API}/inventory/summary", headers=owner).json()
    assert s["product_sales_paise"] == 180_000 and s["product_sales"][0]["quantity"] == 2
    assert s["rental_sales_paise"] == 5_000 and s["rentals_out"] == 1 and s["deposits_held_paise"] == 50_000
    assert [x["id"] for x in s["low_stock"]] == [p["id"]]  # 2 left, reorder level 3
    assert s["stock_value_paise"] == 2 * 70_000

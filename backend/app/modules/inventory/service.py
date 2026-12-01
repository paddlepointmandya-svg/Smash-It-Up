"""Inventory, counter sales and rentals. Functions flush; entrypoints commit.

Lock order (extends ADR-019): product rows (by id) → rental asset → rental → sale → payment → refund.
These flows never lock courts or bookings; a rental may *reference* a booking but never locks it.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.errors import Conflict, NotFound, RuleViolation
from app.core.money import gst_inclusive_portion
from app.core.timeutil import local_day_bounds_utc, zone
from app.modules.audit.service import Actor
from app.modules.audit.service import record as audit
from app.modules.commerce import service as commerce
from app.modules.commerce.models import Payment, Sale, SaleItem
from app.modules.customers.service import get_or_create_by_phone, normalize_phone
from app.modules.facilities.models import Facility
from app.modules.facilities.policy import get_booking_policy
from app.modules.inventory.models import (
    DEPOSIT_METHODS,
    AssetEvent,
    Product,
    Rental,
    RentalAsset,
    StockMovement,
)

PRODUCT_FIELDS = (
    "sku",
    "name",
    "category",
    "price_paise",
    "cost_paise",
    "gst_rate_bps",
    "track_stock",
    "reorder_level",
    "is_active",
)
ASSET_FIELDS = (
    "code",
    "name",
    "kind",
    "rate_paise",
    "deposit_paise",
    "notes",
    "for_rent",
    "purchased_on",
    "purchase_cost_paise",
)

# action → (statuses it may start from, status after; None = unchanged)
ASSET_ACTIONS: dict[str, tuple[tuple[str, ...], str | None]] = {
    "damaged": (("available",), "damaged"),
    "sent_for_repair": (("available", "damaged"), "in_repair"),
    "repaired": (("damaged", "in_repair"), "available"),
    "restrung": (("available", "damaged", "in_repair"), "available"),
    "retired": (("available", "damaged", "in_repair"), "retired"),
    "back_in_service": (("retired",), "available"),
    "note": (("available", "rented", "damaged", "in_repair", "retired"), None),
}
SERVICE_EVENTS = ("repaired", "restrung")


def _user_id(actor: Actor) -> uuid.UUID | None:
    return actor.id if actor.type == "user" else None


# --- products & stock ledger ----------------------------------------------------------------------------
def list_products(db: Session, facility_id: uuid.UUID, *, include_inactive: bool = False) -> list[Product]:
    q = select(Product).where(Product.facility_id == facility_id)
    if not include_inactive:
        q = q.where(Product.is_active.is_(True))
    return list(db.scalars(q.order_by(Product.is_active.desc(), Product.category, Product.name)))


def get_product(db: Session, facility_id: uuid.UUID, product_id: uuid.UUID) -> Product:
    product = db.get(Product, product_id)
    if product is None or product.facility_id != facility_id:
        raise NotFound("Product not found.", code="product_not_found")
    return product


def _sku_taken(db: Session, facility_id: uuid.UUID, sku: str, exclude: uuid.UUID | None = None) -> bool:
    q = select(Product.id).where(Product.facility_id == facility_id, func.lower(Product.sku) == sku.lower())
    if exclude:
        q = q.where(Product.id != exclude)
    return db.scalar(q) is not None


def lock_products(db: Session, facility_id: uuid.UUID, ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, Product]:
    """Lock product rows in id order (deadlock-free between concurrent multi-item sales)."""
    rows = db.scalars(
        select(Product)
        .where(Product.id.in_(sorted(set(ids))), Product.facility_id == facility_id)
        .order_by(Product.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).all()
    found = {p.id: p for p in rows}
    missing = set(ids) - set(found)
    if missing:
        raise NotFound(
            "Product not found.", code="product_not_found", details={"product_ids": [str(m) for m in missing]}
        )
    return found


def _move(
    db: Session,
    product: Product,
    delta: int,
    kind: str,
    actor: Actor,
    *,
    reason: str | None = None,
    unit_cost_paise: int | None = None,
    sale_id: uuid.UUID | None = None,
) -> StockMovement | None:
    """Apply a stock change to a *locked* product and write the ledger row in the same transaction."""
    if not product.track_stock or delta == 0:
        return None
    new_qty = product.stock_qty + delta
    if new_qty < 0:
        raise Conflict(
            f"Only {product.stock_qty} × {product.name} in stock.",
            code="insufficient_stock",
            details={"product_id": str(product.id), "in_stock": product.stock_qty, "requested": -delta},
        )
    product.stock_qty = new_qty
    movement = StockMovement(
        id=uuid.uuid4(),
        facility_id=product.facility_id,
        product_id=product.id,
        kind=kind,
        quantity_delta=delta,
        balance_after=new_qty,
        unit_cost_paise=unit_cost_paise,
        reason=(reason or None) and reason[:200],
        sale_id=sale_id,
        created_by_user_id=_user_id(actor),
        created_at=clock.now(),
    )
    db.add(movement)
    db.flush()
    return movement


def create_product(db: Session, facility: Facility, data: dict, actor: Actor, *, opening_qty: int = 0) -> Product:
    if _sku_taken(db, facility.id, data["sku"]):
        raise Conflict("Another product already uses this code.", code="sku_taken")
    if opening_qty < 0:
        raise RuleViolation("Opening stock cannot be negative.", code="validation_error")
    product = Product(
        id=uuid.uuid4(), facility_id=facility.id, stock_qty=0, **{k: data[k] for k in PRODUCT_FIELDS if k in data}
    )
    db.add(product)
    db.flush()
    if opening_qty and product.track_stock:
        _move(db, product, opening_qty, "opening", actor, reason="Opening stock", unit_cost_paise=product.cost_paise)
    audit(
        db,
        action="product.created",
        entity_type="product",
        entity_id=product.id,
        actor=actor,
        facility_id=facility.id,
        details={"sku": product.sku, "price_paise": product.price_paise, "opening_qty": opening_qty},
    )
    return product


def update_product(db: Session, facility: Facility, product_id: uuid.UUID, patch: dict, actor: Actor) -> Product:
    product = lock_products(db, facility.id, [product_id])[product_id]
    if "sku" in patch and patch["sku"] and _sku_taken(db, facility.id, patch["sku"], exclude=product.id):
        raise Conflict("Another product already uses this code.", code="sku_taken")
    if patch.get("track_stock") is False and product.track_stock and product.stock_qty:
        raise Conflict(
            "Count the stock down to zero before you stop tracking it.",
            code="stock_not_zero",
            details={"in_stock": product.stock_qty},
        )
    changes = {}
    for k in PRODUCT_FIELDS:
        if k in patch and getattr(product, k) != patch[k]:
            changes[k] = [getattr(product, k), patch[k]]
            setattr(product, k, patch[k])
    db.flush()
    if changes:
        audit(
            db,
            action="product.updated",
            entity_type="product",
            entity_id=product.id,
            actor=actor,
            facility_id=facility.id,
            details=changes,
        )
    return product


def receive_stock(
    db: Session,
    facility: Facility,
    product_id: uuid.UUID,
    quantity: int,
    actor: Actor,
    *,
    unit_cost_paise: int | None,
    note: str | None,
) -> StockMovement:
    if quantity <= 0:
        raise RuleViolation("Enter how many arrived.", code="validation_error")
    product = lock_products(db, facility.id, [product_id])[product_id]
    if not product.track_stock:
        raise Conflict("This product does not track stock.", code="stock_not_tracked")
    if unit_cost_paise is not None:
        product.cost_paise = unit_cost_paise
    movement = _move(
        db, product, quantity, "purchase", actor, reason=note or "Stock received", unit_cost_paise=unit_cost_paise
    )
    assert movement is not None
    audit(
        db,
        action="stock.received",
        entity_type="product",
        entity_id=product.id,
        actor=actor,
        facility_id=facility.id,
        details={"quantity": quantity, "unit_cost_paise": unit_cost_paise, "balance": product.stock_qty},
    )
    return movement


def count_stock(
    db: Session, facility: Facility, product_id: uuid.UUID, counted: int, actor: Actor, *, reason: str | None
) -> Product:
    """Shelf count: set stock to what is physically there; the ledger records the difference."""
    if counted < 0:
        raise RuleViolation("A count cannot be negative.", code="validation_error")
    product = lock_products(db, facility.id, [product_id])[product_id]
    if not product.track_stock:
        raise Conflict("This product does not track stock.", code="stock_not_tracked")
    delta = counted - product.stock_qty
    if delta:
        _move(db, product, delta, "count", actor, reason=reason or "Shelf count")
        audit(
            db,
            action="stock.counted",
            entity_type="product",
            entity_id=product.id,
            actor=actor,
            facility_id=facility.id,
            details={"counted": counted, "difference": delta},
        )
    return product


def write_off_stock(
    db: Session, facility: Facility, product_id: uuid.UUID, quantity: int, actor: Actor, *, reason: str
) -> Product:
    if quantity <= 0:
        raise RuleViolation("Enter how many to write off.", code="validation_error")
    product = lock_products(db, facility.id, [product_id])[product_id]
    _move(db, product, -quantity, "damaged", actor, reason=reason)
    audit(
        db,
        action="stock.written_off",
        entity_type="product",
        entity_id=product.id,
        actor=actor,
        facility_id=facility.id,
        details={"quantity": quantity, "reason": reason},
    )
    return product


def list_movements(
    db: Session, facility_id: uuid.UUID, *, product_id: uuid.UUID | None = None, limit: int = 100
) -> list[tuple[StockMovement, Product]]:
    q = (
        select(StockMovement, Product)
        .join(Product, Product.id == StockMovement.product_id)
        .where(StockMovement.facility_id == facility_id)
    )
    if product_id:
        q = q.where(StockMovement.product_id == product_id)
    return [(m, p) for m, p in db.execute(q.order_by(StockMovement.created_at.desc()).limit(limit)).all()]


# --- counter sales --------------------------------------------------------------------------------------
def _customer_id(db: Session, phone: str | None, name: str | None) -> uuid.UUID | None:
    if not phone or not phone.strip():
        return None
    customer, _ = get_or_create_by_phone(db, normalize_phone(phone), full_name=name, source="reception")
    return customer.id


def _new_sale(db: Session, facility: Facility, actor: Actor, customer_id: uuid.UUID | None, notes: str | None) -> Sale:
    sale = Sale(
        id=uuid.uuid4(),
        facility_id=facility.id,
        number=commerce.next_sale_number(db),
        customer_id=customer_id,
        channel="pos",
        status="open",
        created_by_user_id=_user_id(actor),
        notes=notes,
    )
    db.add(sale)
    db.flush()
    return sale


def _line(
    sale: Sale,
    *,
    kind: str,
    description: str,
    unit_price: int,
    quantity: int,
    gst_bps: int,
    product_id: uuid.UUID | None = None,
) -> SaleItem:
    total = unit_price * quantity
    return SaleItem(
        id=uuid.uuid4(),
        sale_id=sale.id,
        kind=kind,
        product_id=product_id,
        description=description[:200],
        quantity=quantity,
        unit_price_paise=unit_price,
        discount_paise=0,
        line_total_paise=total,
        tax_rate_bps=gst_bps,
        tax_paise=gst_inclusive_portion(total, gst_bps) if total > 0 else -gst_inclusive_portion(-total, gst_bps),
    )


def create_counter_sale(
    db: Session,
    facility: Facility,
    actor: Actor,
    *,
    lines: Sequence[tuple[uuid.UUID, int]],
    phone: str | None = None,
    name: str | None = None,
    payment_method: str | None = None,
    payment_reference: str | None = None,
    notes: str | None = None,
) -> Sale:
    """Sell products at the desk. Stock is taken under row locks, so the last unit can only be sold once."""
    if not lines:
        raise RuleViolation("Add at least one item.", code="validation_error")
    qty: dict[uuid.UUID, int] = {}
    for product_id, quantity in lines:
        if quantity <= 0:
            raise RuleViolation("Quantities must be at least 1.", code="validation_error")
        qty[product_id] = qty.get(product_id, 0) + quantity
    customer_id = _customer_id(db, phone, name)
    products = lock_products(db, facility.id, list(qty))
    for p in products.values():
        if not p.is_active:
            raise Conflict(f"{p.name} is no longer sold.", code="product_inactive", details={"product_id": str(p.id)})
    sale = _new_sale(db, facility, actor, customer_id, notes)
    for product_id in qty:  # keep the cashier's order on the receipt
        p = products[product_id]
        db.add(
            _line(
                sale,
                kind="product",
                description=p.name,
                unit_price=p.price_paise,
                quantity=qty[product_id],
                gst_bps=p.gst_rate_bps,
                product_id=p.id,
            )
        )
        _move(db, p, -qty[product_id], "sale", actor, reason=f"Sale {sale.number}", sale_id=sale.id)
    db.flush()
    commerce.recompute_sale(db, sale)
    audit(
        db,
        action="pos.sale_created",
        entity_type="sale",
        entity_id=sale.id,
        actor=actor,
        facility_id=facility.id,
        details={"sale": sale.number, "total_paise": sale.total_paise, "items": {str(k): v for k, v in qty.items()}},
    )
    if payment_method and sale.total_paise > 0:
        commerce.record_counter_payment(db, sale, method=payment_method, actor=actor, reference=payment_reference)
    return sale


def _lock_counter_sale(db: Session, facility_id: uuid.UUID, sale_id: uuid.UUID) -> Sale:
    sale = db.get(Sale, sale_id)
    if sale is None or sale.facility_id != facility_id or sale.channel != "pos":
        raise NotFound("Sale not found.", code="sale_not_found")
    return commerce.lock_sale(db, sale_id)


def collect_counter_payment(
    db: Session,
    facility: Facility,
    actor: Actor,
    sale_id: uuid.UUID,
    *,
    method: str,
    amount_paise: int | None,
    reference: str | None,
) -> Sale:
    sale = _lock_counter_sale(db, facility.id, sale_id)
    commerce.record_counter_payment(
        db, sale, method=method, actor=actor, amount_paise=amount_paise, reference=reference
    )
    return sale


def sold_and_returned(db: Session, sale_id: uuid.UUID) -> dict[uuid.UUID, tuple[int, int]]:
    """Per product on a bill: (sold, already returned). Returns are negative ``discount`` lines carrying the
    product id, so this works the same for stock-tracked and untracked products."""
    out: dict[uuid.UUID, list[int]] = {}
    for pid, kind, q in db.execute(
        select(SaleItem.product_id, SaleItem.kind, func.sum(SaleItem.quantity))
        .where(
            SaleItem.sale_id == sale_id, SaleItem.product_id.is_not(None), SaleItem.kind.in_(("product", "discount"))
        )
        .group_by(SaleItem.product_id, SaleItem.kind)
    ).all():
        out.setdefault(pid, [0, 0])[0 if kind == "product" else 1] += int(q)
    return {k: (v[0], v[1]) for k, v in out.items()}


def return_items(
    db: Session,
    facility: Facility,
    actor: Actor,
    sale_id: uuid.UUID,
    *,
    lines: Sequence[tuple[uuid.UUID, int]],
    refund_method: str | None,
    reason: str,
) -> Sale:
    """Customer brings items back: restock, reduce the bill, and hand back any money already paid.

    The reduction is a negative ``discount`` line (keeps the line_total CHECK and the audit trail); if the
    customer had paid, the refund is recorded and settled immediately with ``refund_method``.
    """
    if not lines:
        raise RuleViolation("Choose what is being returned.", code="validation_error")
    qty: dict[uuid.UUID, int] = {}
    for pid, q in lines:
        if q <= 0:
            raise RuleViolation("Quantities must be at least 1.", code="validation_error")
        qty[pid] = qty.get(pid, 0) + q
    owner = db.get(Sale, sale_id)
    if owner is None or owner.facility_id != facility.id or owner.channel != "pos":
        raise NotFound("Sale not found.", code="sale_not_found")
    products = lock_products(db, facility.id, list(qty))  # lock order: products → sale
    sale = commerce.lock_sale(db, sale_id)
    if sale.voided_at is not None:
        raise Conflict("This sale was voided.", code="sale_void")
    history = sold_and_returned(db, sale.id)
    for pid, q in qty.items():
        sold, back = history.get(pid, (0, 0))
        if q > sold - back:
            raise Conflict(
                "That is more than was sold on this bill.",
                code="return_exceeds_sale",
                details={"product_id": str(pid), "returnable": sold - back},
            )
    for pid, q in qty.items():
        p = products[pid]
        unit = (
            db.scalar(
                select(SaleItem.unit_price_paise)
                .where(SaleItem.sale_id == sale.id, SaleItem.product_id == pid, SaleItem.kind == "product")
                .limit(1)
            )
            or 0
        )
        db.add(
            _line(
                sale,
                kind="discount",
                description=f"Returned: {p.name}",
                unit_price=-unit,
                quantity=q,
                gst_bps=p.gst_rate_bps,
                product_id=pid,
            )
        )
        _move(db, p, q, "return", actor, reason=reason, sale_id=sale.id)
    db.flush()
    commerce.recompute_sale(db, sale)
    due = commerce.balances(sale).refund_due
    if due > 0:
        if refund_method is None:
            raise RuleViolation(
                "Choose how the money goes back.", code="refund_method_required", details={"refund_paise": due}
            )
        for refund in commerce.refund_sale(db, sale, due, reason=f"Return: {reason}", actor=actor):
            if refund.status == "pending":
                commerce.settle_refund(db, facility.id, refund.id, method=refund_method, reference=None, actor=actor)
    audit(
        db,
        action="pos.items_returned",
        entity_type="sale",
        entity_id=sale.id,
        actor=actor,
        facility_id=facility.id,
        details={"sale": sale.number, "items": {str(k): v for k, v in qty.items()}, "refunded_paise": due},
    )
    return sale


def list_counter_sales(
    db: Session, facility: Facility, *, day: date | None = None, unpaid_only: bool = False, limit: int = 100
) -> list[Sale]:
    q = select(Sale).where(Sale.facility_id == facility.id, Sale.channel == "pos")
    if day:
        start, end = local_day_bounds_utc(day, zone(facility.timezone))
        q = q.where(Sale.created_at >= start, Sale.created_at < end)
    if unpaid_only:
        q = q.where(Sale.status.in_(("open", "partially_paid")))
    return list(db.scalars(q.order_by(Sale.created_at.desc()).limit(limit)))


def sale_items(db: Session, sale_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, list[SaleItem]]:
    out: dict[uuid.UUID, list[SaleItem]] = {s: [] for s in sale_ids}
    for item in db.scalars(select(SaleItem).where(SaleItem.sale_id.in_(list(sale_ids))).order_by(SaleItem.created_at)):
        out[item.sale_id].append(item)
    return out


def sale_payments(db: Session, sale_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, list[Payment]]:
    out: dict[uuid.UUID, list[Payment]] = {s: [] for s in sale_ids}
    for p in db.scalars(
        select(Payment)
        .where(Payment.sale_id.in_(list(sale_ids)), Payment.status == "captured")
        .order_by(Payment.captured_at)
    ):
        out[p.sale_id].append(p)
    return out


# --- rental equipment -----------------------------------------------------------------------------------
def list_assets(db: Session, facility_id: uuid.UUID, *, include_retired: bool = False) -> list[RentalAsset]:
    q = select(RentalAsset).where(RentalAsset.facility_id == facility_id)
    if not include_retired:
        q = q.where(RentalAsset.status != "retired")
    return list(db.scalars(q.order_by(RentalAsset.kind, RentalAsset.code)))


def _lock_asset(db: Session, facility_id: uuid.UUID, asset_id: uuid.UUID) -> RentalAsset:
    asset = db.scalar(
        select(RentalAsset)
        .where(RentalAsset.id == asset_id, RentalAsset.facility_id == facility_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if asset is None:
        raise NotFound("Equipment not found.", code="asset_not_found")
    return asset


def create_asset(db: Session, facility: Facility, data: dict, actor: Actor) -> RentalAsset:
    if db.scalar(
        select(RentalAsset.id).where(
            RentalAsset.facility_id == facility.id, func.lower(RentalAsset.code) == data["code"].lower()
        )
    ):
        raise Conflict("Another item already has this tag.", code="asset_code_taken")
    asset = RentalAsset(
        id=uuid.uuid4(), facility_id=facility.id, status="available", **{k: data[k] for k in ASSET_FIELDS if k in data}
    )
    db.add(asset)
    db.flush()
    _asset_event(db, asset, "added", actor, cost_paise=asset.purchase_cost_paise)
    audit(
        db,
        action="rental_asset.created",
        entity_type="rental_asset",
        entity_id=asset.id,
        actor=actor,
        facility_id=facility.id,
        details={"code": asset.code},
    )
    return asset


def update_asset(db: Session, facility: Facility, asset_id: uuid.UUID, patch: dict, actor: Actor) -> RentalAsset:
    asset = _lock_asset(db, facility.id, asset_id)
    if (
        "code" in patch
        and patch["code"]
        and db.scalar(
            select(RentalAsset.id).where(
                RentalAsset.facility_id == facility.id,
                func.lower(RentalAsset.code) == patch["code"].lower(),
                RentalAsset.id != asset.id,
            )
        )
    ):
        raise Conflict("Another item already has this tag.", code="asset_code_taken")
    if patch.get("for_rent") is False and asset.status == "rented":
        raise Conflict("Take it back first, then stop renting it.", code="asset_rented")
    changes = {}
    for k in ASSET_FIELDS:
        if k in patch and getattr(asset, k) != patch[k]:
            changes[k] = [getattr(asset, k), patch[k]]
            setattr(asset, k, patch[k])
    db.flush()
    if changes:
        audit(
            db,
            action="rental_asset.updated",
            entity_type="rental_asset",
            entity_id=asset.id,
            actor=actor,
            facility_id=facility.id,
            details=changes,
        )
    return asset


def _asset_event(
    db: Session,
    asset: RentalAsset,
    kind: str,
    actor: Actor,
    *,
    note: str | None = None,
    cost_paise: int | None = None,
    rental_id: uuid.UUID | None = None,
) -> AssetEvent:
    event = AssetEvent(
        id=uuid.uuid4(),
        facility_id=asset.facility_id,
        asset_id=asset.id,
        kind=kind,
        status_after=asset.status,
        cost_paise=cost_paise,
        note=(note or None) and note[:200],
        rental_id=rental_id,
        created_by_user_id=_user_id(actor),
        created_at=clock.now(),
    )
    db.add(event)
    db.flush()
    return event


def bulk_create_assets(
    db: Session, facility: Facility, data: dict, actor: Actor, *, prefix: str, start: int, count: int
) -> list[RentalAsset]:
    """Tag a batch at once, e.g. prefix "R-", start 1, count 10 → R-01 … R-10."""
    if not 1 <= count <= 200:
        raise RuleViolation("Add between 1 and 200 at a time.", code="validation_error")
    width = max(2, len(str(start + count - 1)))
    codes = [f"{prefix}{n:0{width}d}" for n in range(start, start + count)]
    taken = db.scalars(
        select(RentalAsset.code).where(
            RentalAsset.facility_id == facility.id, func.lower(RentalAsset.code).in_([c.lower() for c in codes])
        )
    ).all()
    if taken:
        raise Conflict(
            "Some of these tags are already used.", code="asset_code_taken", details={"codes": sorted(taken)}
        )
    return [create_asset(db, facility, {**data, "code": code}, actor) for code in codes]


def asset_action(
    db: Session,
    facility: Facility,
    asset_id: uuid.UUID,
    action: str,
    actor: Actor,
    *,
    note: str | None,
    cost_paise: int | None,
) -> RentalAsset:
    """Damage, repair, restring, retire… — every change is kept in the equipment's history."""
    if action not in ASSET_ACTIONS:
        raise RuleViolation("Unknown action.", code="validation_error")
    asset = _lock_asset(db, facility.id, asset_id)
    allowed_from, after = ASSET_ACTIONS[action]
    if asset.status not in allowed_from:
        code = "asset_rented" if asset.status == "rented" else "invalid_asset_transition"
        raise Conflict(
            f"{asset.code} is {asset.status.replace('_', ' ')}; that can't be done now.",
            code=code,
            details={"status": asset.status},
        )
    if action == "note" and not (note and note.strip()):
        raise RuleViolation("Write the note.", code="validation_error")
    if after:
        asset.status = after
    _asset_event(db, asset, action, actor, note=note, cost_paise=cost_paise)
    audit(
        db,
        action=f"rental_asset.{action}",
        entity_type="rental_asset",
        entity_id=asset.id,
        actor=actor,
        facility_id=facility.id,
        details={"code": asset.code, "status": asset.status, "cost_paise": cost_paise, "note": note},
    )
    return asset


def asset_history(db: Session, facility_id: uuid.UUID, asset_id: uuid.UUID) -> list[AssetEvent]:
    return list(
        db.scalars(
            select(AssetEvent)
            .where(AssetEvent.facility_id == facility_id, AssetEvent.asset_id == asset_id)
            .order_by(AssetEvent.created_at.desc())
        )
    )


@dataclass(frozen=True)
class AssetUsage:
    times_rented: int
    rentals_since_service: int
    last_service_at: datetime | None


def asset_usage(db: Session, asset_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, AssetUsage]:
    """How hard each item works: total rentals and rentals since its last repair/restring."""
    if not asset_ids:
        return {}
    ids = list(asset_ids)
    last_service = dict(
        db.execute(
            select(AssetEvent.asset_id, func.max(AssetEvent.created_at))
            .where(AssetEvent.asset_id.in_(ids), AssetEvent.kind.in_(SERVICE_EVENTS))
            .group_by(AssetEvent.asset_id)
        ).all()
    )
    totals = dict(
        db.execute(
            select(Rental.asset_id, func.count()).where(Rental.asset_id.in_(ids)).group_by(Rental.asset_id)
        ).all()
    )
    rows = db.execute(select(Rental.asset_id, Rental.out_at).where(Rental.asset_id.in_(ids))).all()
    since: dict[uuid.UUID, int] = {}
    for aid, out_at in rows:
        if last_service.get(aid) is None or out_at > last_service[aid]:
            since[aid] = since.get(aid, 0) + 1
    return {aid: AssetUsage(int(totals.get(aid, 0)), since.get(aid, 0), last_service.get(aid)) for aid in ids}


def checkout_rental(
    db: Session,
    facility: Facility,
    actor: Actor,
    *,
    asset_id: uuid.UUID,
    renter_name: str,
    phone: str | None = None,
    booking_id: uuid.UUID | None = None,
    fee_paise: int | None = None,
    deposit_paise: int | None = None,
    deposit_method: str | None = None,
    due_at: datetime | None = None,
    payment_method: str | None = None,
    payment_reference: str | None = None,
) -> Rental:
    asset = _lock_asset(db, facility.id, asset_id)
    if not asset.for_rent:
        raise Conflict(f"{asset.code} is venue equipment, not for rent.", code="asset_not_for_rent")
    if asset.status != "available":
        raise Conflict(
            f"{asset.code} is not available ({asset.status}).",
            code="asset_unavailable",
            details={"status": asset.status},
        )
    fee = asset.rate_paise if fee_paise is None else fee_paise
    deposit = asset.deposit_paise if deposit_paise is None else deposit_paise
    if fee < 0 or deposit < 0:
        raise RuleViolation("Amounts cannot be negative.", code="validation_error")
    if deposit and deposit_method not in DEPOSIT_METHODS:
        raise RuleViolation("Say how the deposit was taken.", code="deposit_method_required")
    customer_id = _customer_id(db, phone, renter_name)
    sale = _new_sale(db, facility, actor, customer_id, None)
    db.add(
        _line(
            sale,
            kind="rental",
            description=f"Rental: {asset.name} ({asset.code})",
            unit_price=fee,
            quantity=1,
            gst_bps=get_booking_policy(db, facility.id).gst_rate_bps,
        )
    )
    rental = Rental(
        id=uuid.uuid4(),
        facility_id=facility.id,
        asset_id=asset.id,
        sale_id=sale.id,
        customer_id=customer_id,
        booking_id=booking_id,
        renter_name=renter_name.strip()[:120],
        status="out",
        fee_paise=fee,
        deposit_paise=deposit,
        deposit_status="held" if deposit else "none",
        deposit_method=deposit_method if deposit else None,
        out_at=clock.now(),
        due_at=due_at,
        out_by_user_id=_user_id(actor),
    )
    db.add(rental)
    asset.status = "rented"
    db.flush()
    commerce.recompute_sale(db, sale)
    if payment_method and fee > 0:
        commerce.record_counter_payment(db, sale, method=payment_method, actor=actor, reference=payment_reference)
    audit(
        db,
        action="rental.checked_out",
        entity_type="rental",
        entity_id=rental.id,
        actor=actor,
        facility_id=facility.id,
        details={"asset": asset.code, "fee_paise": fee, "deposit_paise": deposit, "sale": sale.number},
    )
    return rental


@dataclass(frozen=True)
class ReturnResult:
    rental: Rental
    deposit_used_paise: int
    deposit_back_paise: int


def return_rental(
    db: Session,
    facility: Facility,
    actor: Actor,
    rental_id: uuid.UUID,
    *,
    condition: str,
    extra_charge_paise: int = 0,
    note: str | None = None,
    payment_method: str | None = None,
) -> ReturnResult:
    """Close a rental. Any extra charge (late/damage/lost) is added to the bill and taken from the deposit first;
    whatever is left of the deposit goes back to the player."""
    if condition not in ("ok", "damaged", "lost"):
        raise RuleViolation("Unknown condition.", code="validation_error")
    if extra_charge_paise < 0:
        raise RuleViolation("Charges cannot be negative.", code="validation_error")
    head = db.get(Rental, rental_id)
    if head is None or head.facility_id != facility.id:
        raise NotFound("Rental not found.", code="rental_not_found")
    asset = _lock_asset(db, facility.id, head.asset_id)  # lock order: asset → rental → sale
    rental = db.scalar(
        select(Rental).where(Rental.id == rental_id).with_for_update().execution_options(populate_existing=True)
    )
    assert rental is not None
    if rental.status != "out":
        raise Conflict("This item was already returned.", code="rental_closed")
    sale = commerce.lock_sale(db, rental.sale_id)
    if extra_charge_paise:
        label = {"ok": "Late return", "damaged": "Damage charge", "lost": "Lost equipment"}[condition]
        db.add(
            _line(
                sale,
                kind="fee",
                description=f"{label}: {asset.code}",
                unit_price=extra_charge_paise,
                quantity=1,
                gst_bps=get_booking_policy(db, facility.id).gst_rate_bps,
            )
        )
        db.flush()
        commerce.recompute_sale(db, sale)
    used = 0
    if rental.deposit_status == "held":
        used = min(rental.deposit_paise, commerce.balances(sale).balance_due)
        if used:
            commerce.record_counter_payment(
                db,
                sale,
                method=rental.deposit_method or "other",
                actor=actor,
                amount_paise=used,
                reference="From deposit",
            )
        rental.deposit_status = "kept" if used else "returned"
    if payment_method and commerce.balances(sale).balance_due > 0:
        commerce.record_counter_payment(db, sale, method=payment_method, actor=actor)
    now = clock.now()
    rental.status = "lost" if condition == "lost" else "returned"
    rental.returned_at = now
    rental.returned_by_user_id = _user_id(actor)
    rental.extra_charge_paise = extra_charge_paise
    rental.return_note = (note or None) and note[:200]
    asset.status = {"ok": "available", "damaged": "damaged", "lost": "retired"}[condition]
    db.flush()
    if condition != "ok":
        kind = "damaged" if condition == "damaged" else "lost"
        _asset_event(db, asset, kind, actor, note=note or f"Returned by {rental.renter_name}", rental_id=rental.id)
    back = rental.deposit_paise - used if rental.deposit_paise else 0
    audit(
        db,
        action="rental.returned",
        entity_type="rental",
        entity_id=rental.id,
        actor=actor,
        facility_id=facility.id,
        details={
            "asset": asset.code,
            "condition": condition,
            "extra_charge_paise": extra_charge_paise,
            "deposit_used_paise": used,
            "deposit_back_paise": back,
        },
    )
    return ReturnResult(rental=rental, deposit_used_paise=used, deposit_back_paise=back)


def list_rentals(
    db: Session, facility_id: uuid.UUID, *, open_only: bool = True, limit: int = 100
) -> list[tuple[Rental, RentalAsset, Sale]]:
    q = (
        select(Rental, RentalAsset, Sale)
        .join(RentalAsset, RentalAsset.id == Rental.asset_id)
        .join(Sale, Sale.id == Rental.sale_id)
        .where(Rental.facility_id == facility_id)
    )
    if open_only:
        q = q.where(Rental.status == "out")
    return [(r, a, s) for r, a, s in db.execute(q.order_by(Rental.out_at.desc()).limit(limit)).all()]


# --- summary --------------------------------------------------------------------------------------------
def summary(db: Session, facility: Facility, day: date) -> dict:
    start, end = local_day_bounds_utc(day, zone(facility.timezone))
    products = list_products(db, facility.id)
    low = [p for p in products if p.track_stock and p.stock_qty <= p.reorder_level]
    stock_value = sum(p.stock_qty * (p.cost_paise or 0) for p in products if p.track_stock)
    sold = db.execute(
        select(Product.id, Product.name, func.sum(SaleItem.quantity), func.sum(SaleItem.line_total_paise))
        .join(SaleItem, SaleItem.product_id == Product.id)
        .join(Sale, Sale.id == SaleItem.sale_id)
        .where(
            Sale.facility_id == facility.id,
            Sale.voided_at.is_(None),
            Sale.created_at >= start,
            Sale.created_at < end,
            SaleItem.kind.in_(("product", "discount")),
        )
        .group_by(Product.id, Product.name)
        .order_by(func.sum(SaleItem.line_total_paise).desc())
    ).all()
    rental_rev = db.scalar(
        select(func.coalesce(func.sum(SaleItem.line_total_paise), 0))
        .join(Sale, Sale.id == SaleItem.sale_id)
        .where(
            Sale.facility_id == facility.id,
            Sale.voided_at.is_(None),
            Sale.created_at >= start,
            Sale.created_at < end,
            or_(SaleItem.kind == "rental", SaleItem.kind == "fee"),
        )
    )
    now = clock.now()
    out_rows = db.scalars(select(Rental).where(Rental.facility_id == facility.id, Rental.status == "out")).all()
    unpaid = db.scalar(
        select(func.count())
        .select_from(Sale)
        .where(Sale.facility_id == facility.id, Sale.channel == "pos", Sale.status.in_(("open", "partially_paid")))
    )
    month_start, _ = local_day_bounds_utc(day.replace(day=1), zone(facility.timezone))
    equipment = db.execute(
        select(RentalAsset.kind, RentalAsset.status, func.count())
        .where(RentalAsset.facility_id == facility.id)
        .group_by(RentalAsset.kind, RentalAsset.status)
        .order_by(RentalAsset.kind, RentalAsset.status)
    ).all()
    month = (AssetEvent.facility_id == facility.id, AssetEvent.created_at >= month_start, AssetEvent.created_at < end)
    damaged_month = db.scalar(
        select(func.count()).select_from(AssetEvent).where(*month, AssetEvent.kind.in_(("damaged", "lost")))
    )
    repair_cost = db.scalar(
        select(func.coalesce(func.sum(AssetEvent.cost_paise), 0)).where(
            *month, AssetEvent.kind.in_(("repaired", "restrung", "sent_for_repair"))
        )
    )
    written_off = -StockMovement.quantity_delta
    write_offs = db.execute(
        select(Product.name, func.sum(written_off), func.sum(written_off * func.coalesce(Product.cost_paise, 0)))
        .join(Product, Product.id == StockMovement.product_id)
        .where(
            StockMovement.facility_id == facility.id,
            StockMovement.kind == "damaged",
            StockMovement.created_at >= month_start,
            StockMovement.created_at < end,
        )
        .group_by(Product.name)
        .order_by(func.sum(written_off).desc())
    ).all()
    return {
        "equipment": [{"kind": k, "status": st, "count": int(n)} for k, st, n in equipment],
        "damaged_this_month": int(damaged_month or 0),
        "repair_cost_this_month_paise": int(repair_cost or 0),
        "write_offs_this_month": [{"name": n, "quantity": int(q), "cost_paise": int(c)} for n, q, c in write_offs],
        "day": day,
        "low_stock": low,
        "stock_value_paise": stock_value,
        "product_sales": [
            {"product_id": pid, "name": n, "quantity": int(q), "total_paise": int(t)} for pid, n, q, t in sold
        ],
        "product_sales_paise": sum(int(t) for *_, t in sold),
        "rental_sales_paise": int(rental_rev or 0),
        "rentals_out": len(out_rows),
        "rentals_overdue": sum(1 for r in out_rows if r.due_at is not None and r.due_at < now),
        "deposits_held_paise": sum(r.deposit_paise for r in out_rows if r.deposit_status == "held"),
        "unpaid_sales": int(unpaid or 0),
    }

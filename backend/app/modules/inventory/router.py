"""Inventory, counter (POS) sales and equipment rentals — staff only. Routers hold no business rules."""

import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Header, Query
from fastapi.responses import JSONResponse
from sqlalchemy import select

from app.core import clock
from app.core.errors import Forbidden
from app.core.timeutil import zone
from app.modules.bookings.idempotency import run_idempotent
from app.modules.commerce import service as commerce
from app.modules.commerce.models import Sale
from app.modules.customers.models import Customer
from app.modules.identity.deps import CurrentFacility, DbSession, Perm
from app.modules.identity.service import Principal
from app.modules.inventory import service
from app.modules.inventory.models import Product, Rental, RentalAsset
from app.modules.inventory.schemas import (
    AssetActionIn,
    AssetBulkIn,
    AssetEventOut,
    AssetIn,
    AssetOut,
    AssetPatch,
    CounterPaymentIn,
    CounterSaleIn,
    CounterSaleOut,
    CountIn,
    EquipmentCount,
    InventorySummaryOut,
    MovementOut,
    ProductIn,
    ProductOut,
    ProductPatch,
    ReceiveIn,
    RentalIn,
    RentalOut,
    RentalReturnIn,
    ReturnIn,
    SaleLineOut,
    SalePaymentOut,
    SoldLine,
    WriteOffIn,
    WriteOffLine,
)

router = APIRouter(prefix="/admin", tags=["admin · inventory"])


def _require(principal: Principal, permission: str) -> None:
    if not principal.can(permission):
        raise Forbidden(details={"missing_permissions": [permission]})


def _product_out(p: Product) -> ProductOut:
    return ProductOut(
        id=p.id,
        sku=p.sku,
        name=p.name,
        category=p.category,
        price_paise=p.price_paise,
        cost_paise=p.cost_paise,
        gst_rate_bps=p.gst_rate_bps,
        track_stock=p.track_stock,
        stock_qty=p.stock_qty,
        reorder_level=p.reorder_level,
        is_active=p.is_active,
        low_stock=p.track_stock and p.stock_qty <= p.reorder_level,
    )


def _asset_out(a: RentalAsset, usage: service.AssetUsage | None = None) -> AssetOut:
    return AssetOut(
        id=a.id,
        code=a.code,
        name=a.name,
        kind=a.kind,
        rate_paise=a.rate_paise,
        deposit_paise=a.deposit_paise,
        status=a.status,
        notes=a.notes,
        for_rent=a.for_rent,
        purchased_on=a.purchased_on,
        purchase_cost_paise=a.purchase_cost_paise,
        times_rented=usage.times_rented if usage else 0,
        rentals_since_service=usage.rentals_since_service if usage else 0,
        last_service_at=usage.last_service_at if usage else None,
    )


def _sales_out(db: DbSession, sales: list[Sale]) -> list[CounterSaleOut]:
    ids = [s.id for s in sales]
    items = service.sale_items(db, ids)
    payments = service.sale_payments(db, ids)
    names = {}
    customer_ids = {s.customer_id for s in sales if s.customer_id}
    if customer_ids:
        names = dict(db.execute(select(Customer.id, Customer.full_name).where(Customer.id.in_(customer_ids))).all())
    out = []
    for s in sales:
        history = service.sold_and_returned(db, s.id)
        out.append(
            CounterSaleOut(
                id=s.id,
                number=s.number,
                status=s.status,
                created_at=s.created_at,
                customer_name=names.get(s.customer_id) if s.customer_id else None,
                total_paise=s.total_paise,
                paid_paise=s.paid_paise,
                refunded_paise=s.refunded_paise,
                balance_due_paise=commerce.balances(s).balance_due,
                tax_paise=s.tax_paise,
                lines=[
                    SaleLineOut(
                        kind=i.kind,
                        product_id=i.product_id,
                        description=i.description,
                        quantity=i.quantity,
                        unit_price_paise=i.unit_price_paise,
                        line_total_paise=i.line_total_paise,
                    )
                    for i in items[s.id]
                ],
                payments=[
                    SalePaymentOut(
                        method=p.method, amount_paise=p.amount_paise, reference=p.reference, captured_at=p.captured_at
                    )
                    for p in payments[s.id]
                ],
                returnable={str(pid): sold - back for pid, (sold, back) in history.items() if sold - back > 0},
            )
        )
    return out


def _rental_out(db: DbSession, r: Rental, a: RentalAsset, s: Sale, deposit_back: int | None = None) -> RentalOut:
    return RentalOut(
        id=r.id,
        asset=_asset_out(a),
        renter_name=r.renter_name,
        status=r.status,
        fee_paise=r.fee_paise,
        extra_charge_paise=r.extra_charge_paise,
        deposit_paise=r.deposit_paise,
        deposit_status=r.deposit_status,
        deposit_method=r.deposit_method,
        out_at=r.out_at,
        due_at=r.due_at,
        returned_at=r.returned_at,
        overdue=r.status == "out" and r.due_at is not None and r.due_at < clock.now(),
        sale_id=s.id,
        sale_number=s.number,
        balance_due_paise=commerce.balances(s).balance_due,
        deposit_back_paise=deposit_back,
    )


# --- products -------------------------------------------------------------------------------------------
@router.get("/products", response_model=list[ProductOut])
def list_products(
    db: DbSession, facility: CurrentFacility, principal: Perm("inventory.view"), include_inactive: bool = False
) -> list[ProductOut]:
    return [_product_out(p) for p in service.list_products(db, facility.id, include_inactive=include_inactive)]


@router.post("/products", response_model=ProductOut, status_code=201)
def create_product(
    body: ProductIn, db: DbSession, facility: CurrentFacility, principal: Perm("inventory.manage")
) -> ProductOut:
    data = body.model_dump(exclude={"opening_qty"})
    product = service.create_product(db, facility, data, principal.actor, opening_qty=body.opening_qty)
    db.commit()
    return _product_out(product)


@router.patch("/products/{product_id}", response_model=ProductOut)
def update_product(
    product_id: uuid.UUID,
    body: ProductPatch,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("inventory.manage"),
) -> ProductOut:
    product = service.update_product(db, facility, product_id, body.model_dump(exclude_unset=True), principal.actor)
    db.commit()
    return _product_out(product)


@router.post("/products/{product_id}/receive", response_model=ProductOut)
def receive_stock(
    product_id: uuid.UUID,
    body: ReceiveIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("inventory.manage"),
) -> ProductOut:
    service.receive_stock(
        db, facility, product_id, body.quantity, principal.actor, unit_cost_paise=body.unit_cost_paise, note=body.note
    )
    db.commit()
    return _product_out(service.get_product(db, facility.id, product_id))


@router.post("/products/{product_id}/count", response_model=ProductOut)
def count_stock(
    product_id: uuid.UUID, body: CountIn, db: DbSession, facility: CurrentFacility, principal: Perm("inventory.manage")
) -> ProductOut:
    product = service.count_stock(db, facility, product_id, body.counted, principal.actor, reason=body.reason)
    db.commit()
    return _product_out(product)


@router.post("/products/{product_id}/write-off", response_model=ProductOut)
def write_off(
    product_id: uuid.UUID,
    body: WriteOffIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("inventory.manage"),
) -> ProductOut:
    product = service.write_off_stock(db, facility, product_id, body.quantity, principal.actor, reason=body.reason)
    db.commit()
    return _product_out(product)


@router.get("/stock-movements", response_model=list[MovementOut])
def list_movements(
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("inventory.view"),
    product_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> list[MovementOut]:
    return [
        MovementOut(
            id=m.id,
            product_id=m.product_id,
            product_name=p.name,
            kind=m.kind,
            quantity_delta=m.quantity_delta,
            balance_after=m.balance_after,
            unit_cost_paise=m.unit_cost_paise,
            reason=m.reason,
            sale_id=m.sale_id,
            created_at=m.created_at,
        )
        for m, p in service.list_movements(db, facility.id, product_id=product_id, limit=limit)
    ]


@router.get("/inventory/summary", response_model=InventorySummaryOut)
def inventory_summary(
    db: DbSession, facility: CurrentFacility, principal: Perm("inventory.view"), day: date | None = None
) -> InventorySummaryOut:
    data = service.summary(db, facility, day or clock.now().astimezone(zone(facility.timezone)).date())
    data["low_stock"] = [_product_out(p) for p in data["low_stock"]]
    data["product_sales"] = [SoldLine(**x) for x in data["product_sales"]]
    data["equipment"] = [EquipmentCount(**x) for x in data["equipment"]]
    data["write_offs_this_month"] = [WriteOffLine(**x) for x in data["write_offs_this_month"]]
    return InventorySummaryOut(**data)


# --- counter sales --------------------------------------------------------------------------------------
@router.get("/pos/sales", response_model=list[CounterSaleOut])
def list_sales(
    db: DbSession, facility: CurrentFacility, principal: Perm("pos.sell"), day: date | None = None, unpaid: bool = False
) -> list[CounterSaleOut]:
    return _sales_out(db, service.list_counter_sales(db, facility, day=day, unpaid_only=unpaid))


@router.post("/pos/sales", status_code=201, responses={201: {"model": CounterSaleOut}})
def create_sale(
    body: CounterSaleIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("pos.sell"),
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> JSONResponse:
    if body.payment_method:
        _require(principal, "payments.collect")

    def handler() -> tuple[int, dict]:
        sale = service.create_counter_sale(
            db,
            facility,
            principal.actor,
            lines=[(line.product_id, line.quantity) for line in body.lines],
            phone=body.phone,
            name=body.name,
            payment_method=body.payment_method,
            payment_reference=body.payment_reference,
            notes=body.notes,
        )
        return 201, _sales_out(db, [sale])[0].model_dump(mode="json")

    status, payload = run_idempotent(
        db,
        scope=f"user:{principal.id}:pos_sale",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
        handler=handler,
    )
    return JSONResponse(status_code=status, content=payload)


@router.post("/pos/sales/{sale_id}/payments", response_model=CounterSaleOut)
def collect_payment(
    sale_id: uuid.UUID,
    body: CounterPaymentIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("payments.collect"),
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> JSONResponse:
    def handler() -> tuple[int, dict]:
        sale = service.collect_counter_payment(
            db,
            facility,
            principal.actor,
            sale_id,
            method=body.method,
            amount_paise=body.amount_paise,
            reference=body.reference,
        )
        return 200, _sales_out(db, [sale])[0].model_dump(mode="json")

    status, payload = run_idempotent(
        db,
        scope=f"user:{principal.id}:pos_collect:{sale_id}",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
        handler=handler,
    )
    return JSONResponse(status_code=status, content=payload)


@router.post("/pos/sales/{sale_id}/returns", response_model=CounterSaleOut)
def return_items(
    sale_id: uuid.UUID,
    body: ReturnIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("pos.sell", "payments.refund"),
) -> CounterSaleOut:
    sale = service.return_items(
        db,
        facility,
        principal.actor,
        sale_id,
        lines=[(line.product_id, line.quantity) for line in body.lines],
        refund_method=body.refund_method,
        reason=body.reason,
    )
    db.commit()
    return _sales_out(db, [sale])[0]


# --- rental equipment -----------------------------------------------------------------------------------
@router.get("/rental-assets", response_model=list[AssetOut])
def list_assets(
    db: DbSession, facility: CurrentFacility, principal: Perm("rentals.manage"), include_retired: bool = False
) -> list[AssetOut]:
    assets = service.list_assets(db, facility.id, include_retired=include_retired)
    usage = service.asset_usage(db, [a.id for a in assets])
    return [_asset_out(a, usage.get(a.id)) for a in assets]


@router.post("/rental-assets/bulk", response_model=list[AssetOut], status_code=201)
def bulk_create_assets(
    body: AssetBulkIn, db: DbSession, facility: CurrentFacility, principal: Perm("inventory.manage")
) -> list[AssetOut]:
    data = body.model_dump(exclude={"prefix", "start", "count"})
    assets = service.bulk_create_assets(
        db, facility, data, principal.actor, prefix=body.prefix, start=body.start, count=body.count
    )
    db.commit()
    return [_asset_out(a) for a in assets]


@router.post("/rental-assets/{asset_id}/actions", response_model=AssetOut)
def asset_action(
    asset_id: uuid.UUID,
    body: AssetActionIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("rentals.manage"),
) -> AssetOut:
    # Reception reports damage and adds notes; repairs, restringing and retiring are stock decisions.
    if body.action not in ("damaged", "note"):
        _require(principal, "inventory.manage")
    asset = service.asset_action(
        db, facility, asset_id, body.action, principal.actor, note=body.note, cost_paise=body.cost_paise
    )
    db.commit()
    return _asset_out(asset, service.asset_usage(db, [asset.id])[asset.id])


@router.get("/rental-assets/{asset_id}/history", response_model=list[AssetEventOut])
def asset_history(
    asset_id: uuid.UUID, db: DbSession, facility: CurrentFacility, principal: Perm("rentals.manage")
) -> list[AssetEventOut]:
    return [
        AssetEventOut(
            id=e.id,
            kind=e.kind,
            status_after=e.status_after,
            cost_paise=e.cost_paise,
            note=e.note,
            rental_id=e.rental_id,
            created_at=e.created_at,
        )
        for e in service.asset_history(db, facility.id, asset_id)
    ]


@router.post("/rental-assets", response_model=AssetOut, status_code=201)
def create_asset(
    body: AssetIn, db: DbSession, facility: CurrentFacility, principal: Perm("inventory.manage")
) -> AssetOut:
    asset = service.create_asset(db, facility, body.model_dump(), principal.actor)
    db.commit()
    return _asset_out(asset)


@router.patch("/rental-assets/{asset_id}", response_model=AssetOut)
def update_asset(
    asset_id: uuid.UUID, body: AssetPatch, db: DbSession, facility: CurrentFacility, principal: Perm("inventory.manage")
) -> AssetOut:
    asset = service.update_asset(db, facility, asset_id, body.model_dump(exclude_unset=True), principal.actor)
    db.commit()
    return _asset_out(asset)


@router.get("/rentals", response_model=list[RentalOut])
def list_rentals(
    db: DbSession, facility: CurrentFacility, principal: Perm("rentals.manage"), open_only: bool = True
) -> list[RentalOut]:
    return [_rental_out(db, r, a, s) for r, a, s in service.list_rentals(db, facility.id, open_only=open_only)]


@router.post("/rentals", status_code=201, responses={201: {"model": RentalOut}})
def checkout(
    body: RentalIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("rentals.manage"),
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> JSONResponse:
    if body.payment_method:
        _require(principal, "payments.collect")

    def handler() -> tuple[int, dict]:
        rental = service.checkout_rental(
            db,
            facility,
            principal.actor,
            asset_id=body.asset_id,
            renter_name=body.renter_name,
            phone=body.phone,
            booking_id=body.booking_id,
            fee_paise=body.fee_paise,
            deposit_paise=body.deposit_paise,
            deposit_method=body.deposit_method,
            due_at=body.due_at,
            payment_method=body.payment_method,
            payment_reference=body.payment_reference,
        )
        asset = db.get(RentalAsset, rental.asset_id)
        sale = db.get(Sale, rental.sale_id)
        return 201, _rental_out(db, rental, asset, sale).model_dump(mode="json")

    status, payload = run_idempotent(
        db,
        scope=f"user:{principal.id}:rental",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
        handler=handler,
    )
    return JSONResponse(status_code=status, content=payload)


@router.post("/rentals/{rental_id}/return", response_model=RentalOut)
def return_rental(
    rental_id: uuid.UUID,
    body: RentalReturnIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("rentals.manage"),
) -> RentalOut:
    if body.payment_method or body.extra_charge_paise:
        _require(principal, "payments.collect")
    result = service.return_rental(
        db,
        facility,
        principal.actor,
        rental_id,
        condition=body.condition,
        extra_charge_paise=body.extra_charge_paise,
        note=body.note,
        payment_method=body.payment_method,
    )
    db.commit()
    rental = result.rental
    return _rental_out(
        db, rental, db.get(RentalAsset, rental.asset_id), db.get(Sale, rental.sale_id), result.deposit_back_paise
    )

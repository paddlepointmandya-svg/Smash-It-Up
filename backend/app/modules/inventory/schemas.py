import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

Category = Literal["shuttles", "equipment", "accessories", "drinks", "snacks", "other"]
CounterMethod = Literal["cash", "upi", "card", "bank_transfer", "other"]
DepositMethod = Literal["cash", "upi", "card", "other"]


class _Code(BaseModel):
    @field_validator("sku", "code", mode="before", check_fields=False)
    @classmethod
    def _strip(cls, v: object) -> object:
        return v.strip().upper() if isinstance(v, str) else v


class ProductIn(_Code):
    sku: str = Field(min_length=1, max_length=32, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
    name: str = Field(min_length=1, max_length=120)
    category: Category = "other"
    price_paise: int = Field(ge=0, le=10_000_000)
    cost_paise: int | None = Field(default=None, ge=0, le=10_000_000)
    gst_rate_bps: int = Field(default=1800, ge=0, le=2800)
    track_stock: bool = True
    reorder_level: int = Field(default=0, ge=0, le=100_000)
    opening_qty: int = Field(default=0, ge=0, le=100_000)


class ProductPatch(_Code):
    sku: str | None = Field(default=None, min_length=1, max_length=32, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
    name: str | None = Field(default=None, min_length=1, max_length=120)
    category: Category | None = None
    price_paise: int | None = Field(default=None, ge=0, le=10_000_000)
    cost_paise: int | None = Field(default=None, ge=0, le=10_000_000)
    gst_rate_bps: int | None = Field(default=None, ge=0, le=2800)
    track_stock: bool | None = None
    reorder_level: int | None = Field(default=None, ge=0, le=100_000)
    is_active: bool | None = None


class ProductOut(BaseModel):
    id: uuid.UUID
    sku: str
    name: str
    category: str
    price_paise: int
    cost_paise: int | None
    gst_rate_bps: int
    track_stock: bool
    stock_qty: int
    reorder_level: int
    is_active: bool
    low_stock: bool


class ReceiveIn(BaseModel):
    quantity: int = Field(gt=0, le=100_000)
    unit_cost_paise: int | None = Field(default=None, ge=0, le=10_000_000)
    note: str | None = Field(default=None, max_length=200)


class CountIn(BaseModel):
    counted: int = Field(ge=0, le=100_000)
    reason: str | None = Field(default=None, max_length=200)


class WriteOffIn(BaseModel):
    quantity: int = Field(gt=0, le=100_000)
    reason: str = Field(min_length=2, max_length=200)


class MovementOut(BaseModel):
    id: uuid.UUID
    product_id: uuid.UUID
    product_name: str
    kind: str
    quantity_delta: int
    balance_after: int
    unit_cost_paise: int | None
    reason: str | None
    sale_id: uuid.UUID | None
    created_at: datetime


# --- counter sales --------------------------------------------------------------------------------------
class SaleLineIn(BaseModel):
    product_id: uuid.UUID
    quantity: int = Field(gt=0, le=1000)


class CounterSaleIn(BaseModel):
    lines: list[SaleLineIn] = Field(min_length=1, max_length=50)
    phone: str | None = Field(default=None, max_length=20)
    name: str | None = Field(default=None, max_length=120)
    payment_method: CounterMethod | None = None  # None = pay later
    payment_reference: str | None = Field(default=None, max_length=100)
    notes: str | None = Field(default=None, max_length=500)


class CounterPaymentIn(BaseModel):
    method: CounterMethod
    amount_paise: int | None = Field(default=None, gt=0)
    reference: str | None = Field(default=None, max_length=100)


class ReturnIn(BaseModel):
    lines: list[SaleLineIn] = Field(min_length=1, max_length=50)
    refund_method: CounterMethod | None = None
    reason: str = Field(min_length=2, max_length=200)


class SaleLineOut(BaseModel):
    kind: str
    product_id: uuid.UUID | None
    description: str
    quantity: int
    unit_price_paise: int
    line_total_paise: int


class SalePaymentOut(BaseModel):
    method: str
    amount_paise: int
    reference: str | None
    captured_at: datetime | None


class CounterSaleOut(BaseModel):
    id: uuid.UUID
    number: str
    status: str
    created_at: datetime
    customer_name: str | None
    total_paise: int
    paid_paise: int
    refunded_paise: int
    balance_due_paise: int
    tax_paise: int
    lines: list[SaleLineOut]
    payments: list[SalePaymentOut]
    returnable: dict[str, int]


# --- rentals --------------------------------------------------------------------------------------------
AssetKind = Literal["racket", "shoes", "net", "machine", "other"]


class AssetIn(_Code):
    code: str = Field(min_length=1, max_length=24, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
    name: str = Field(min_length=1, max_length=120)
    kind: AssetKind = "racket"
    rate_paise: int = Field(ge=0, le=10_000_000)
    deposit_paise: int = Field(default=0, ge=0, le=10_000_000)
    notes: str | None = Field(default=None, max_length=500)
    for_rent: bool = True
    purchased_on: date | None = None
    purchase_cost_paise: int | None = Field(default=None, ge=0, le=10_000_000)


class AssetBulkIn(BaseModel):
    prefix: str = Field(min_length=1, max_length=16, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
    start: int = Field(default=1, ge=0, le=99_999)
    count: int = Field(ge=1, le=200)
    name: str = Field(min_length=1, max_length=120)
    kind: AssetKind = "racket"
    rate_paise: int = Field(default=0, ge=0, le=10_000_000)
    deposit_paise: int = Field(default=0, ge=0, le=10_000_000)
    for_rent: bool = True
    purchased_on: date | None = None
    purchase_cost_paise: int | None = Field(default=None, ge=0, le=10_000_000)

    @field_validator("prefix", mode="before")
    @classmethod
    def _upper(cls, v: object) -> object:
        return v.strip().upper() if isinstance(v, str) else v


class AssetActionIn(BaseModel):
    action: Literal["damaged", "sent_for_repair", "repaired", "restrung", "retired", "back_in_service", "note"]
    note: str | None = Field(default=None, max_length=200)
    cost_paise: int | None = Field(default=None, ge=0, le=10_000_000)


class AssetEventOut(BaseModel):
    id: uuid.UUID
    kind: str
    status_after: str
    cost_paise: int | None
    note: str | None
    rental_id: uuid.UUID | None
    created_at: datetime


class AssetPatch(_Code):
    code: str | None = Field(default=None, min_length=1, max_length=24, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
    name: str | None = Field(default=None, min_length=1, max_length=120)
    kind: AssetKind | None = None
    rate_paise: int | None = Field(default=None, ge=0, le=10_000_000)
    deposit_paise: int | None = Field(default=None, ge=0, le=10_000_000)
    notes: str | None = Field(default=None, max_length=500)
    for_rent: bool | None = None
    purchased_on: date | None = None
    purchase_cost_paise: int | None = Field(default=None, ge=0, le=10_000_000)


class AssetOut(BaseModel):
    id: uuid.UUID
    code: str
    name: str
    kind: str
    rate_paise: int
    deposit_paise: int
    status: str
    notes: str | None
    for_rent: bool
    purchased_on: date | None
    purchase_cost_paise: int | None
    times_rented: int = 0
    rentals_since_service: int = 0
    last_service_at: datetime | None = None


class RentalIn(BaseModel):
    asset_id: uuid.UUID
    renter_name: str = Field(min_length=1, max_length=120)
    phone: str | None = Field(default=None, max_length=20)
    booking_id: uuid.UUID | None = None
    fee_paise: int | None = Field(default=None, ge=0, le=10_000_000)
    deposit_paise: int | None = Field(default=None, ge=0, le=10_000_000)
    deposit_method: DepositMethod | None = None
    due_at: datetime | None = None
    payment_method: CounterMethod | None = None
    payment_reference: str | None = Field(default=None, max_length=100)


class RentalReturnIn(BaseModel):
    condition: Literal["ok", "damaged", "lost"] = "ok"
    extra_charge_paise: int = Field(default=0, ge=0, le=10_000_000)
    note: str | None = Field(default=None, max_length=200)
    payment_method: CounterMethod | None = None


class RentalOut(BaseModel):
    id: uuid.UUID
    asset: AssetOut
    renter_name: str
    status: str
    fee_paise: int
    extra_charge_paise: int
    deposit_paise: int
    deposit_status: str
    deposit_method: str | None
    out_at: datetime
    due_at: datetime | None
    returned_at: datetime | None
    overdue: bool
    sale_id: uuid.UUID
    sale_number: str
    balance_due_paise: int
    deposit_back_paise: int | None = None


class SoldLine(BaseModel):
    product_id: uuid.UUID
    name: str
    quantity: int
    total_paise: int


class EquipmentCount(BaseModel):
    kind: str
    status: str
    count: int


class WriteOffLine(BaseModel):
    name: str
    quantity: int
    cost_paise: int


class InventorySummaryOut(BaseModel):
    day: date
    equipment: list[EquipmentCount]
    damaged_this_month: int
    repair_cost_this_month_paise: int
    write_offs_this_month: list[WriteOffLine]
    low_stock: list[ProductOut]
    stock_value_paise: int
    product_sales: list[SoldLine]
    product_sales_paise: int
    rental_sales_paise: int
    rentals_out: int
    rentals_overdue: int
    deposits_held_paise: int
    unpaid_sales: int

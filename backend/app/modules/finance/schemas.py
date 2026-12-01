import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.modules.finance.models import EXPENSE_CATEGORIES, EXPENSE_METHODS

Category = Literal[EXPENSE_CATEGORIES]  # type: ignore[valid-type]
Method = Literal[EXPENSE_METHODS]  # type: ignore[valid-type]


class SummaryOut(BaseModel):
    start: date
    end: date
    money_in_paise: int
    money_in_by_method: dict[str, int]
    refunds_out_paise: int
    refunds_out_by_method: dict[str, int]
    refunds_pending_paise: int
    expenses_paise: int
    expenses_by_category: dict[str, int]
    sold_paise: int
    sold_by_stream: dict[str, int]
    net_paise: int
    bookings_count: int
    owed_to_us_paise: int
    deposits_held_paise: int


class OwedOut(BaseModel):
    sale_id: uuid.UUID
    number: str
    created_at: datetime
    channel: str
    customer_name: str | None
    customer_phone: str | None
    booking_reference: str | None
    total_paise: int
    paid_paise: int
    due_paise: int


class ExpenseIn(BaseModel):
    spent_on: date
    category: Category
    method: Method
    amount_paise: int = Field(gt=0, le=100_000_000_00)
    payee: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=300)
    reference: str | None = Field(default=None, max_length=100)
    # Cash only: did this come out of the counter drawer (affects the nightly count) or from your own pocket?
    from_drawer: bool = True


class ExpenseOut(BaseModel):
    id: uuid.UUID
    spent_on: date
    category: str
    method: str
    amount_paise: int
    payee: str | None
    note: str | None
    reference: str | None
    from_drawer: bool
    created_at: datetime
    voided_at: datetime | None
    void_reason: str | None


class VoidIn(BaseModel):
    reason: str = Field(min_length=2, max_length=200)


class ExpectedCashOut(BaseModel):
    business_date: date
    opening_float_paise: int
    collected_paise: int
    refunded_paise: int
    expenses_paise: int
    expected_paise: int
    closed: bool


class CloseIn(BaseModel):
    business_date: date
    counted_cash_paise: int = Field(ge=0, le=100_000_000_00)
    opening_float_paise: int = Field(default=0, ge=0, le=100_000_00)
    note: str | None = Field(default=None, max_length=1000)


class RecountIn(BaseModel):
    counted_cash_paise: int = Field(ge=0, le=100_000_000_00)
    note: str = Field(min_length=2, max_length=1000)


class CloseOut(BaseModel):
    id: uuid.UUID
    business_date: date
    opening_float_paise: int
    expected_cash_paise: int
    counted_cash_paise: int
    difference_paise: int
    note: str | None
    closed_at: datetime

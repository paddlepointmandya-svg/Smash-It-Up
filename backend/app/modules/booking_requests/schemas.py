import uuid
from datetime import datetime
from typing import Literal

from pydantic import AwareDatetime, BaseModel, Field


class RequestIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    phone: str = Field(min_length=6, max_length=20)
    start_at: AwareDatetime
    duration_minutes: int = Field(gt=0, le=480)
    court_id: uuid.UUID | None = None
    note: str | None = Field(default=None, max_length=500)
    source: Literal["online", "qr"] = "online"


class RequestReceipt(BaseModel):
    reference: str
    start_at: datetime
    end_at: datetime
    duration_minutes: int
    court_name: str | None
    quoted_price_paise: int | None


class RequestOut(BaseModel):
    id: uuid.UUID
    reference: str
    name: str
    phone: str
    court_id: uuid.UUID | None
    court_name: str | None
    start_at: datetime
    end_at: datetime
    duration_minutes: int
    quoted_price_paise: int | None
    note: str | None
    status: str
    staff_note: str | None
    created_at: datetime
    booking_reference: str | None
    slot_free: bool | None = None  # open requests: is the asked slot still free right now?


class MarkIn(BaseModel):
    status: Literal["contacted", "declined"]
    staff_note: str | None = Field(default=None, max_length=1000)


class BookIn(BaseModel):
    court_id: uuid.UUID | None = None
    # Money taken at the desk when the booking is made; None / pay_later = collect later.
    payment_method: Literal["cash", "upi", "card", "pay_later"] = "pay_later"
    payment_reference: str | None = Field(default=None, max_length=120)


class RequestCount(BaseModel):
    new: int


class LookupIn(BaseModel):
    # In the body, never the query string: a phone number should not end up in logs or browser history.
    phone: str = Field(min_length=6, max_length=20)


class LookupRowOut(BaseModel):
    kind: Literal["booking", "request"]
    reference: str
    court_name: str | None
    start_at: datetime
    end_at: datetime
    duration_minutes: int
    status: str
    due_paise: int | None


class LookupOut(BaseModel):
    phone_masked: str
    rows: list[LookupRowOut]

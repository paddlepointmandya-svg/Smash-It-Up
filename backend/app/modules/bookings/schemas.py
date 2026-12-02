"""API models for bookings, availability, live board, venue admin and QR. Money = integer paise."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any, Literal

from pydantic import AwareDatetime, BaseModel, Field

from app.modules.commerce.schemas import RefundOut


class CourtRef(BaseModel):
    id: uuid.UUID
    code: str
    slug: str
    name: str
    sport: str


# --- availability ---------------------------------------------------------------------------------------
class SlotOut(BaseModel):
    start_at: datetime
    end_at: datetime
    available: bool
    reason: str | None
    price_paise: int | None
    labels: list[str]


class WindowOut(BaseModel):
    start_at: datetime
    end_at: datetime


class OccupancyOut(BaseModel):
    start_at: datetime
    end_at: datetime
    kind: str
    booking_id: uuid.UUID | None = None
    status: str | None = None


class CourtAvailabilityOut(BaseModel):
    court: CourtRef
    open_windows: list[WindowOut]
    slots: list[SlotOut]
    occupancy: list[OccupancyOut]


class AvailabilityOut(BaseModel):
    date: date
    duration_minutes: int
    granularity_minutes: int
    timezone: str
    generated_at: datetime
    courts: list[CourtAvailabilityOut]


# --- bookings -------------------------------------------------------------------------------------------
class BookingOut(BaseModel):
    id: uuid.UUID
    reference: str
    status: str
    payment_status: str
    source: str
    court: CourtRef
    start_at: datetime
    end_at: datetime
    duration_minutes: int
    price_paise: int
    discount_paise: int
    total_paise: int
    paid_paise: int
    balance_paise: int
    refund_due_paise: int
    refund_pending_paise: int = 0  # recorded refunds not yet handed back at the counter
    hold_expires_at: datetime | None
    customer_name: str | None
    customer_phone_masked: str | None
    can_cancel: bool
    can_reschedule: bool
    refund_if_cancelled_percent: int = 0
    refund_if_cancelled_paise: int = 0
    change_deadline: datetime | None
    view_url: str | None
    created_at: datetime


class StatusChangeOut(BaseModel):
    from_status: str | None
    to_status: str
    changed_at: datetime
    actor_type: str
    reason: str | None


class PaymentOut(BaseModel):
    id: uuid.UUID
    provider: str
    method: str
    status: str
    amount_paise: int
    reference: str | None
    captured_at: datetime | None
    created_at: datetime


class AdminBookingOut(BookingOut):
    customer_id: uuid.UUID | None
    customer_phone: str | None
    guest_name: str | None
    notes: str | None
    customer_note: str | None
    sale_id: uuid.UUID | None
    sale_number: str | None
    checked_in_at: datetime | None
    checked_out_at: datetime | None
    cancelled_at: datetime | None
    cancel_reason: str | None
    reschedule_count: int
    history: list[StatusChangeOut] = []
    payments: list[PaymentOut] = []
    refunds: list[RefundOut] = []


class BookingPage(BaseModel):
    items: list[AdminBookingOut]
    total: int


class PaymentInitOut(BaseModel):
    id: uuid.UUID
    provider: str
    amount_paise: int
    checkout: dict[str, Any]


class CheckoutOut(BaseModel):
    booking: BookingOut
    payment: PaymentInitOut | None


class CreateBookingIn(BaseModel):
    court_id: uuid.UUID
    start_at: AwareDatetime
    duration_minutes: int = Field(gt=0, le=480)
    source: Literal["online", "qr"] = "online"
    qr_code: str | None = Field(default=None, max_length=32)
    customer_note: str | None = Field(default=None, max_length=500)


class RescheduleIn(BaseModel):
    start_at: AwareDatetime
    duration_minutes: int | None = Field(default=None, gt=0, le=480)
    court_id: uuid.UUID | None = None
    override: bool = False


class StaffRescheduleIn(RescheduleIn):
    price_override_paise: int | None = Field(default=None, ge=0)  # new agreed total; needs bookings.override


class CancelIn(BaseModel):
    reason: str | None = Field(default=None, max_length=200)


class StaffCancelIn(BaseModel):
    reason: str = Field(min_length=2, max_length=200)
    refund_mode: Literal["none", "full", "policy", "custom"] = "policy"
    refund_amount_paise: int | None = Field(default=None, ge=0)


class CounterPaymentIn(BaseModel):
    method: Literal["cash", "upi", "card", "bank_transfer", "other"]
    amount_paise: int | None = Field(default=None, gt=0)
    reference: str | None = Field(default=None, max_length=100)


class WalkInPaymentIn(BaseModel):
    method: Literal["cash", "upi", "card", "bank_transfer", "other", "pay_later"]
    amount_paise: int | None = Field(default=None, gt=0)
    reference: str | None = Field(default=None, max_length=100)


class StaffBookingIn(BaseModel):
    court_id: uuid.UUID
    start_at: AwareDatetime
    duration_minutes: int = Field(gt=0, le=480)
    source: Literal["reception", "phone", "admin"] = "reception"
    customer_id: uuid.UUID | None = None
    phone: str | None = Field(default=None, max_length=20)
    name: str | None = Field(default=None, max_length=120)
    payment: WalkInPaymentIn | None = None
    price_override_paise: int | None = Field(default=None, ge=0)
    override: bool = False
    notes: str | None = Field(default=None, max_length=1000)


class CheckInIn(BaseModel):
    override: bool = False


class ScanIn(BaseModel):
    payload: str = Field(min_length=6, max_length=500)
    override: bool = False


# --- live board / public status -------------------------------------------------------------------------
class BoardEntryOut(BaseModel):
    booking_id: uuid.UUID
    reference: str
    status: str
    payment_status: str
    start_at: datetime
    end_at: datetime
    customer_name: str | None
    total_paise: int


class CourtBoardOut(BaseModel):
    court: CourtRef
    state: str
    until: datetime | None
    next_free_at: datetime | None
    current: BoardEntryOut | None
    upcoming: list[BoardEntryOut]
    today: list[BoardEntryOut]


class LiveOut(BaseModel):
    now: datetime
    timezone: str
    courts: list[CourtBoardOut]


class CourtStatusOut(BaseModel):
    court: CourtRef
    state: Literal["available", "in_use", "maintenance", "closed"]
    until: datetime | None
    next_free_at: datetime | None


# --- facility / venue admin -----------------------------------------------------------------------------
class PublicPolicyOut(BaseModel):
    allowed_durations: list[int]
    slot_granularity_minutes: int
    max_advance_days: int
    hold_minutes: int
    cancellation_cutoff_minutes: int
    refund_percent_before_cutoff: int
    refund_percent_after_cutoff: int
    late_cancellation_allowed: bool
    customer_can_reschedule: bool


class FacilityPublicOut(BaseModel):
    slug: str
    name: str
    legal_name: str | None
    timezone: str
    currency: str
    phone: str | None
    email: str | None
    address: list[str]
    maps_url: str | None
    courts: list[CourtRef]
    policy: PublicPolicyOut
    online_booking_enabled: bool = True  # false: show availability, book via reception


class QrResolveOut(BaseModel):
    kind: str
    facility_slug: str
    court_id: uuid.UUID | None
    court_slug: str | None
    court_name: str | None
    code: str


class QrCodeOut(BaseModel):
    id: uuid.UUID
    kind: str
    court_id: uuid.UUID | None
    label: str
    code: str
    url: str
    is_active: bool
    scan_count: int
    last_scanned_at: datetime | None
    created_at: datetime


class CourtOut(CourtRef):
    display_order: int
    is_active: bool
    online_booking_enabled: bool
    description: str | None


class CourtIn(BaseModel):
    code: str = Field(min_length=1, max_length=16)
    slug: str = Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$", max_length=64)
    name: str = Field(min_length=1, max_length=120)
    sport: str = Field(default="pickleball", pattern=r"^[a-z_]+$", max_length=32)
    display_order: int = 0
    is_active: bool = True
    online_booking_enabled: bool = True
    description: str | None = Field(default=None, max_length=1000)


class CourtPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    sport: str | None = Field(default=None, pattern=r"^[a-z_]+$", max_length=32)
    display_order: int | None = None
    is_active: bool | None = None
    online_booking_enabled: bool | None = None
    description: str | None = Field(default=None, max_length=1000)


class HoursWindow(BaseModel):
    day_of_week: int = Field(ge=0, le=6, description="0 = Monday … 6 = Sunday")
    open_minute: int = Field(ge=0, le=1439)
    close_minute: int = Field(ge=1, le=1440)


class HoursIn(BaseModel):
    windows: list[HoursWindow] = Field(max_length=50)


class BlockIn(BaseModel):
    court_id: uuid.UUID
    start_at: AwareDatetime
    end_at: AwareDatetime
    reason: Literal["maintenance", "closure", "event", "coaching", "other"] = "maintenance"
    note: str | None = Field(default=None, max_length=500)


class BlockOut(BaseModel):
    id: uuid.UUID
    court_id: uuid.UUID
    start_at: datetime
    end_at: datetime
    reason: str
    note: str | None
    created_at: datetime


class PricingRuleIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    court_id: uuid.UUID | None = None
    days_of_week: list[int] = Field(min_length=1, max_length=7)
    start_minute: int = Field(ge=0, le=1439)
    end_minute: int = Field(ge=15, le=1440)
    rate_per_hour_paise: int = Field(gt=0, le=10_000_000)
    priority: int = 0
    valid_from: date | None = None
    valid_to: date | None = None
    is_active: bool = True


class PricingRulePatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    days_of_week: list[int] | None = Field(default=None, min_length=1, max_length=7)
    start_minute: int | None = Field(default=None, ge=0, le=1439)
    end_minute: int | None = Field(default=None, ge=15, le=1440)
    rate_per_hour_paise: int | None = Field(default=None, gt=0, le=10_000_000)
    priority: int | None = None
    valid_from: date | None = None
    valid_to: date | None = None
    is_active: bool | None = None


class PricingRuleOut(PricingRuleIn):
    id: uuid.UUID

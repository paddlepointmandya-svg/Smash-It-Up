"""Booking policy — every business rule the owner can tune, validated in one place."""

from __future__ import annotations

import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import clock
from app.modules.facilities.models import BusinessSetting

BOOKING_POLICY_KEY = "booking_policy"


class BookingPolicy(BaseModel):
    model_config = ConfigDict(extra="forbid")

    slot_granularity_minutes: Literal[15, 30, 60] = 30
    allowed_durations: list[int] = Field(default_factory=lambda: [30, 60, 90, 120])
    hold_minutes: int = Field(10, ge=2, le=60)
    min_lead_minutes: int = Field(0, ge=0, le=24 * 60)
    max_advance_days: int = Field(14, ge=0, le=180)
    max_active_holds_per_customer: int = Field(2, ge=1, le=10)
    cancellation_cutoff_minutes: int = Field(240, ge=0, le=7 * 24 * 60)
    refund_percent_before_cutoff: int = Field(100, ge=0, le=100)
    # After the cutoff customers may still cancel online (until the start) for this refund — often 0. Cancelling
    # beats a no-show for the venue: the court is freed and can be sold again.
    refund_percent_after_cutoff: int = Field(0, ge=0, le=100)
    late_cancellation_allowed: bool = True
    customer_can_reschedule: bool = True
    checkin_opens_minutes_before: int = Field(30, ge=0, le=240)
    no_show_grace_minutes: int = Field(15, ge=0, le=120)
    assume_attended_if_not_checked_in: bool = True
    gst_rate_bps: int = Field(1800, ge=0, le=2800)
    prices_include_gst: Literal[True] = True  # GST-exclusive pricing arrives with POS (Phase 4)

    @field_validator("allowed_durations")
    @classmethod
    def _durations(cls, v: list[int]) -> list[int]:
        cleaned = sorted(set(v))
        if not cleaned or any(d <= 0 or d > 480 for d in cleaned):
            raise ValueError("durations must be between 1 and 480 minutes")
        return cleaned

    @model_validator(mode="after")
    def _durations_on_grid(self) -> BookingPolicy:
        bad = [d for d in self.allowed_durations if d % self.slot_granularity_minutes]
        if bad:
            raise ValueError(f"durations {bad} are not multiples of the {self.slot_granularity_minutes}-minute grid")
        if self.refund_percent_after_cutoff > self.refund_percent_before_cutoff:
            raise ValueError("refund_percent_after_cutoff cannot exceed refund_percent_before_cutoff")
        return self


def get_booking_policy(db: Session, facility_id: uuid.UUID) -> BookingPolicy:
    raw = db.scalar(
        select(BusinessSetting.value).where(
            BusinessSetting.facility_id == facility_id, BusinessSetting.key == BOOKING_POLICY_KEY
        )
    )
    return BookingPolicy.model_validate(raw) if raw else BookingPolicy()


def set_booking_policy(
    db: Session, facility_id: uuid.UUID, policy: BookingPolicy, *, user_id: uuid.UUID | None
) -> BookingPolicy:
    row = db.scalar(
        select(BusinessSetting)
        .where(BusinessSetting.facility_id == facility_id, BusinessSetting.key == BOOKING_POLICY_KEY)
        .with_for_update()
    )
    value = policy.model_dump(mode="json")
    if row is None:
        db.add(
            BusinessSetting(
                facility_id=facility_id,
                key=BOOKING_POLICY_KEY,
                value=value,
                updated_by_user_id=user_id,
                updated_at=clock.now(),
            )
        )
    else:
        row.value = value
        row.updated_by_user_id = user_id
    db.flush()
    return policy

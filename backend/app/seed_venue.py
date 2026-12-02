"""Venue defaults for Smash It Up: 2 pickleball courts, hours, pricing, policy, QR codes.

The sport lives on each court (``courts.sport``), never in the wording: badminton courts are planned, and adding
them must not mean another rename. Court names stay plain ("Court 1") so the sport can change under them.

Confirmed by the owner (2026-11-29): open 05:00–23:00 every day; bookings of at least 1 hour; cancelling 24 h or more
before the start refunds 60 %, later cancellations refund nothing (customers may still cancel to free the court).
Price (owner, 2026-11-30): ₹400 per hour, every day, all hours. Owners/managers change it in Admin → Pricing
(add peak/weekend rules there whenever wanted).
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.facilities.models import BusinessSetting, Court, CourtOperatingHours, Facility, PricingRule
from app.modules.facilities.policy import BOOKING_POLICY_KEY, BookingPolicy, set_booking_policy
from app.modules.qr.service import ensure_default_codes

OPEN_MINUTE, CLOSE_MINUTE = 5 * 60, 23 * 60
WEEKDAYS, WEEKEND = [0, 1, 2, 3, 4], [5, 6]
STANDARD_RATE_PAISE = 40_000  # ₹400/h
SMASH_IT_UP_POLICY = BookingPolicy(
    allowed_durations=[60, 90, 120],  # minimum 1 hour
    cancellation_cutoff_minutes=24 * 60,
    refund_percent_before_cutoff=60,
    refund_percent_after_cutoff=0,
    late_cancellation_allowed=True,
)


def seed_venue(db: Session, facility: Facility) -> list[str]:
    created: list[str] = []
    if not db.scalar(select(Court.id).where(Court.facility_id == facility.id).limit(1)):
        for i in (1, 2):
            court = Court(
                facility_id=facility.id,
                code=f"C{i}",
                slug=f"court-{i}",
                name=f"Court {i}",
                sport="pickleball",
                display_order=i,
            )
            db.add(court)
            db.flush()
            for day in range(7):
                db.add(
                    CourtOperatingHours(
                        court_id=court.id, day_of_week=day, open_minute=OPEN_MINUTE, close_minute=CLOSE_MINUTE
                    )
                )
        created += ["courts", "operating_hours"]
    if not db.scalar(select(PricingRule.id).where(PricingRule.facility_id == facility.id).limit(1)):
        db.add(
            PricingRule(
                facility_id=facility.id,
                name="Standard",
                days_of_week=WEEKDAYS + WEEKEND,
                start_minute=OPEN_MINUTE,
                end_minute=CLOSE_MINUTE,
                rate_per_hour_paise=STANDARD_RATE_PAISE,
            )
        )
        created.append("pricing_rules")
    if not db.scalar(
        select(BusinessSetting.id).where(
            BusinessSetting.facility_id == facility.id, BusinessSetting.key == BOOKING_POLICY_KEY
        )
    ):
        set_booking_policy(db, facility.id, SMASH_IT_UP_POLICY, user_id=None)
        created.append("booking_policy")
    db.flush()
    if ensure_default_codes(db, facility):
        created.append("qr_codes")
    return created

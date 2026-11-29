"""Venue defaults for Smash It Up: 2 badminton courts, hours, pricing, policy, QR codes.

PLACEHOLDER values (confirm with the owner before go-live): hours 06:00–23:00 daily;
Off-peak ₹400/h Mon–Fri 06:00–17:00; Peak ₹600/h Mon–Fri 17:00–23:00; Weekend ₹600/h Sat–Sun.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.facilities.models import BusinessSetting, Court, CourtOperatingHours, Facility, PricingRule
from app.modules.facilities.policy import BOOKING_POLICY_KEY, BookingPolicy, set_booking_policy
from app.modules.qr.service import ensure_default_codes

OPEN_MINUTE, CLOSE_MINUTE = 6 * 60, 23 * 60
WEEKDAYS, WEEKEND = [0, 1, 2, 3, 4], [5, 6]


def seed_venue(db: Session, facility: Facility) -> list[str]:
    created: list[str] = []
    if not db.scalar(select(Court.id).where(Court.facility_id == facility.id).limit(1)):
        for i in (1, 2):
            court = Court(
                facility_id=facility.id,
                code=f"C{i}",
                slug=f"court-{i}",
                name=f"Badminton Court {i}",
                sport="badminton",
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
        db.add_all(
            [
                PricingRule(
                    facility_id=facility.id,
                    name="Off-peak",
                    days_of_week=WEEKDAYS,
                    start_minute=OPEN_MINUTE,
                    end_minute=17 * 60,
                    rate_per_hour_paise=40_000,
                ),
                PricingRule(
                    facility_id=facility.id,
                    name="Peak",
                    days_of_week=WEEKDAYS,
                    start_minute=17 * 60,
                    end_minute=CLOSE_MINUTE,
                    rate_per_hour_paise=60_000,
                ),
                PricingRule(
                    facility_id=facility.id,
                    name="Weekend",
                    days_of_week=WEEKEND,
                    start_minute=OPEN_MINUTE,
                    end_minute=CLOSE_MINUTE,
                    rate_per_hour_paise=60_000,
                ),
            ]
        )
        created.append("pricing_rules")
    if not db.scalar(
        select(BusinessSetting.id).where(
            BusinessSetting.facility_id == facility.id, BusinessSetting.key == BOOKING_POLICY_KEY
        )
    ):
        set_booking_policy(db, facility.id, BookingPolicy(), user_id=None)
        created.append("booking_policy")
    db.flush()
    if ensure_default_codes(db, facility):
        created.append("qr_codes")
    return created

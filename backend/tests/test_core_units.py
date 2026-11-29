from datetime import date

import pytest

from app.core.ids import booking_reference, normalize_reference
from app.core.money import format_inr, gst_inclusive_portion, percent_of, prorate_rate
from app.core.security import sign_value, verify_signed_value
from app.core.timeutil import local_at, local_day_bounds_utc, zone
from app.modules.facilities.policy import BookingPolicy

IST = zone("Asia/Kolkata")


def test_gst_inclusive_portion_rounds_half_up():
    assert gst_inclusive_portion(11_800, 1800) == 1_800  # ₹118 → ₹18 GST
    assert gst_inclusive_portion(60_000, 1800) == 9_153  # ₹600 incl. 18% → ₹91.53
    assert gst_inclusive_portion(0, 1800) == 0
    assert gst_inclusive_portion(50_000, 0) == 0


def test_percent_and_prorate_are_integer_exact():
    assert percent_of(60_000, 50) == 30_000
    assert percent_of(333, 50) == 167  # half-up
    assert prorate_rate(40_000, 30) == 20_000
    assert prorate_rate(45_000, 15) == 11_250


def test_format_inr_uses_indian_grouping():
    assert format_inr(123456789) == "₹12,34,567.89"
    assert format_inr(60_000) == "₹600.00"
    assert format_inr(-5) == "-₹0.05"


def test_booking_reference_shape_and_normalisation():
    ref = booking_reference()
    assert ref.startswith("SIU-") and len(ref) == 10
    assert all(ch not in "ILOU" for ch in ref[4:])
    assert normalize_reference(" siu-7k4q9m ") == "SIU-7K4Q9M"
    assert normalize_reference("SIU7K4Q9M") == "SIU-7K4Q9M"
    assert normalize_reference("SIU-OIL123") == "SIU-011123"


def test_local_day_bounds_ist():
    start, end = local_day_bounds_utc(date(2026, 12, 1), IST)
    assert start.isoformat() == "2026-11-30T18:30:00+00:00"
    assert (end - start).total_seconds() == 86_400
    assert local_at(date(2026, 12, 1), 1440, IST).date() == date(2026, 12, 2)


def test_signed_values_verify_and_reject_tampering():
    token = sign_value("booking-id-1", purpose="booking")
    assert verify_signed_value("booking-id-1", token, purpose="booking")
    assert not verify_signed_value("booking-id-2", token, purpose="booking")
    assert not verify_signed_value("booking-id-1", token, purpose="receipt")
    assert not verify_signed_value("booking-id-1", None, purpose="booking")


def test_policy_rejects_durations_off_grid():
    with pytest.raises(ValueError):
        BookingPolicy(slot_granularity_minutes=30, allowed_durations=[45])
    assert BookingPolicy(allowed_durations=[120, 60, 60]).allowed_durations == [60, 120]

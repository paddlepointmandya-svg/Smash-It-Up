"""Booking engine rules, lifecycle and the database-level invariant."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import insert, select
from sqlalchemy.exc import IntegrityError

from app.core import clock
from app.core.errors import AppError
from app.modules.bookings import service as engine
from app.modules.bookings import workflows
from app.modules.bookings.availability import day_availability
from app.modules.bookings.models import Booking, BookingStatusHistory
from app.modules.commerce.models import Sale
from app.modules.facilities import service as facilities
from app.modules.facilities.policy import get_booking_policy
from app.modules.identity.service import Principal
from tests.helpers import ist, venue

NOW = datetime(2026, 12, 1, 4, 30, tzinfo=UTC)  # Tue 10:00 IST


@pytest.fixture
def v(db, seeded):
    clock.freeze(NOW)
    return venue(db)


def hold(db, v, customer, start, court=None, minutes=60):
    return engine.create_booking(
        db,
        v.facility,
        court_id=(court or v.court1).id,
        start_at=start,
        duration_minutes=minutes,
        audience="customer",
        actor=v.owner,
        source="online",
        status="held",
        customer=customer,
    )


def confirm(db, v, start, court=None, minutes=60, name="Walk-in"):
    return engine.create_booking(
        db,
        v.facility,
        court_id=(court or v.court1).id,
        start_at=start,
        duration_minutes=minutes,
        audience="staff",
        actor=v.owner,
        source="reception",
        status="confirmed",
        guest_name=name,
    )


def code_of(fn) -> str:
    with pytest.raises(AppError) as info:
        fn()
    return info.value.code


def test_overlap_rejected_adjacent_and_other_court_allowed(db, v):
    a = v.customer(db)
    hold(db, v, a, ist(2026, 12, 1, 18))
    db.commit()
    assert code_of(lambda: confirm(db, v, ist(2026, 12, 1, 18, 30))) == "slot_unavailable"
    db.rollback()
    confirm(db, v, ist(2026, 12, 1, 19))  # adjacent: [) ranges never overlap
    confirm(db, v, ist(2026, 12, 1, 18), court=v.court2)
    db.commit()
    assert db.scalar(select(Booking).where(Booking.status == "held")).hold_expires_at == NOW + timedelta(minutes=10)


def test_database_constraint_blocks_overlap_even_without_the_engine(db, v):
    confirm(db, v, ist(2026, 12, 1, 18))
    db.commit()
    with pytest.raises(IntegrityError) as info:
        db.execute(
            insert(Booking).values(
                id=uuid.uuid4(),
                facility_id=v.facility.id,
                court_id=v.court1.id,
                reference="SIU-RAW001",
                guest_name="Bypass",
                source="admin",
                status="confirmed",
                payment_status="unpaid",
                start_at=ist(2026, 12, 1, 18, 30),
                end_at=ist(2026, 12, 1, 19, 30),
                duration_minutes=60,
                price_paise=1,
                discount_paise=0,
                total_paise=1,
            )
        )
    assert info.value.orig.diag.constraint_name == "ex_bookings_court_no_overlap"


@pytest.mark.parametrize(
    ("start", "minutes", "expected"),
    [
        (ist(2026, 12, 2, 4, 30), 60, "outside_operating_hours"),  # opens 05:00
        (ist(2026, 12, 1, 22, 30), 60, "outside_operating_hours"),
        (ist(2026, 12, 1, 18, 15), 60, "invalid_slot_alignment"),
        (ist(2026, 12, 1, 18), 45, "invalid_duration"),
        (ist(2026, 12, 1, 18), 30, "invalid_duration"),  # minimum 1 hour
        (ist(2026, 12, 1, 9), 60, "in_the_past"),
        (ist(2026, 12, 20, 18), 60, "too_far_in_advance"),
    ],
)
def test_slot_validation(db, v, start, minutes, expected):
    assert code_of(lambda: hold(db, v, v.customer(db), start, minutes=minutes)) == expected


def test_staff_may_book_the_current_slot_customers_may_not(db, v):
    clock.freeze(ist(2026, 12, 1, 18, 10))
    assert code_of(lambda: hold(db, v, v.customer(db), ist(2026, 12, 1, 18))) == "in_the_past"
    db.rollback()
    assert confirm(db, v, ist(2026, 12, 1, 18)).status == "confirmed"


def test_inactive_court_cannot_be_booked(db, v):
    v.court2.is_active = False
    db.flush()
    assert code_of(lambda: hold(db, v, v.customer(db), ist(2026, 12, 1, 18), court=v.court2)) == "court_unavailable"


def test_maintenance_block_prevents_bookings_and_detects_conflicts(db, v):
    facilities.create_block(
        db,
        v.facility,
        court_id=v.court1.id,
        start_at=ist(2026, 12, 1, 18),
        end_at=ist(2026, 12, 1, 20),
        reason="maintenance",
        note="Net repair",
        actor=v.owner,
    )
    db.commit()
    assert code_of(lambda: hold(db, v, v.customer(db), ist(2026, 12, 1, 18, 30))) == "slot_unavailable"
    db.rollback()
    confirm(db, v, ist(2026, 12, 1, 21))
    db.commit()
    err = code_of(
        lambda: facilities.create_block(
            db,
            v.facility,
            court_id=v.court1.id,
            start_at=ist(2026, 12, 1, 20, 30),
            end_at=ist(2026, 12, 1, 21, 30),
            reason="maintenance",
            note=None,
            actor=v.owner,
        )
    )
    assert err == "block_conflicts_with_bookings"


def test_expired_hold_frees_the_slot_and_is_expired_by_next_writer(db, v):
    a = v.customer(db, "+919000000011", "A")
    first = hold(db, v, a, ist(2026, 12, 1, 18))
    db.commit()
    clock.advance(minutes=11)
    _, days = day_availability(
        db, v.facility, ist(2026, 12, 1, 0).date(), 60, audience="customer", court_ids=[v.court1.id]
    )
    slot = next(s for s in days[0].slots if s.start_at == ist(2026, 12, 1, 18))
    assert slot.available
    b = v.customer(db, "+919000000012", "B")
    hold(db, v, b, ist(2026, 12, 1, 18))
    db.commit()
    db.refresh(first)
    assert first.status == "expired"
    reasons = db.scalars(select(BookingStatusHistory.reason).where(BookingStatusHistory.booking_id == first.id)).all()
    assert "hold_expired" in reasons


def test_hold_limit_per_customer(db, v):
    a = v.customer(db)
    hold(db, v, a, ist(2026, 12, 1, 18))
    hold(db, v, a, ist(2026, 12, 1, 18), court=v.court2)
    assert code_of(lambda: hold(db, v, a, ist(2026, 12, 1, 20))) == "hold_limit_reached"


def test_sweeper_expires_and_finishes_sessions(db, v):
    a = v.customer(db)
    held = hold(db, v, a, ist(2026, 12, 1, 18))
    played = confirm(db, v, ist(2026, 12, 1, 10, 30), court=v.court2)
    unchecked = confirm(db, v, ist(2026, 12, 1, 11, 30), court=v.court2)
    db.commit()
    clock.freeze(ist(2026, 12, 1, 10, 31))
    engine.check_in(db, played, v.owner, policy=get_booking_policy(db, v.facility.id), override=True)
    db.commit()
    clock.freeze(ist(2026, 12, 1, 13, 0))
    counts = engine.sweep(db)
    db.commit()
    assert counts == {"expired_holds": 1, "checked_out": 1, "completed_unchecked": 1, "no_shows": 0}
    for b in (held, played, unchecked):
        db.refresh(b)
    assert (held.status, played.status, unchecked.status) == ("expired", "completed", "completed")


def test_check_in_requires_payment_window_and_valid_state(db, v):
    booking = confirm(db, v, ist(2026, 12, 1, 18))
    db.commit()
    policy = get_booking_policy(db, v.facility.id)
    clock.freeze(ist(2026, 12, 1, 17, 0))
    assert (
        code_of(lambda: engine.check_in(db, booking, v.owner, policy=policy, override=False)) == "checkin_window_closed"
    )
    clock.freeze(ist(2026, 12, 1, 17, 45))
    assert code_of(lambda: engine.check_in(db, booking, v.owner, policy=policy, override=False)) == "payment_required"
    engine.check_in(db, booking, v.owner, policy=policy, override=True)
    assert booking.status == "checked_in"
    assert code_of(lambda: engine.cancel(db, booking, v.owner, reason="x")) == "invalid_state_transition"


def test_no_show_only_after_grace(db, v):
    booking = confirm(db, v, ist(2026, 12, 1, 18))
    policy = get_booking_policy(db, v.facility.id)
    clock.freeze(ist(2026, 12, 1, 18, 10))
    assert code_of(lambda: engine.mark_no_show(db, booking, v.owner, policy=policy)) == "too_early_for_no_show"
    clock.freeze(ist(2026, 12, 1, 18, 16))
    engine.mark_no_show(db, booking, v.owner, policy=policy)
    assert booking.status == "no_show"


def _staff_principal(v) -> Principal:
    from app.modules.identity.permissions import PERMISSIONS

    return Principal(
        type="user", id=v.owner.id, session_id=uuid.uuid4(), roles=("owner",), permissions=frozenset(PERMISSIONS)
    )


def test_staff_reschedule_reprices_and_adjusts_the_sale(db, v):
    staff = _staff_principal(v)
    booking = workflows.staff_booking(
        db,
        v.facility,
        staff,
        court_id=v.court1.id,
        start_at=ist(2026, 12, 1, 15),
        duration_minutes=60,
        source="reception",
        name="Ravi",
        payment_method="cash",
    )
    db.commit()
    assert booking.total_paise == 40_000 and booking.payment_status == "paid"
    workflows.reschedule_booking(
        db,
        v.facility,
        staff,
        booking.id,
        court_id=None,
        start_at=ist(2026, 12, 1, 18),
        duration_minutes=None,
        audience="staff",
    )
    db.commit()
    sale = db.get(Sale, booking.sale_id)
    assert (booking.total_paise, sale.total_paise, booking.payment_status) == (60_000, 60_000, "partially_paid")
    assert booking.reschedule_count == 1


def test_customer_reschedule_allows_same_price_only(db, v):
    a = v.customer(db)
    customer = Principal(type="customer", id=a.id, session_id=uuid.uuid4())
    booking = hold(db, v, a, ist(2026, 12, 1, 18))
    db.commit()
    moved = workflows.reschedule_booking(
        db,
        v.facility,
        customer,
        booking.id,
        court_id=v.court2.id,
        start_at=ist(2026, 12, 1, 19),
        duration_minutes=None,
        audience="customer",
    )
    assert moved.court_id == v.court2.id
    err = code_of(
        lambda: workflows.reschedule_booking(
            db,
            v.facility,
            customer,
            booking.id,
            court_id=None,
            start_at=ist(2026, 12, 1, 15),
            duration_minutes=None,
            audience="customer",
        )
    )
    assert err == "price_change_requires_staff"

"""Real concurrency against PostgreSQL: many simultaneous requests for one slot → exactly one winner."""

import threading
import time
import uuid
from datetime import UTC, datetime
from itertools import pairwise

import pytest
from sqlalchemy import select, text

from app.core import clock
from app.core.db import SessionLocal, get_engine
from app.core.errors import AppError
from app.modules.bookings import service as engine
from app.modules.bookings.models import Booking
from app.modules.facilities import service as facilities
from app.modules.facilities.models import Facility
from tests.helpers import ist, venue


@pytest.fixture
def v(db, seeded):
    clock.freeze(datetime(2026, 12, 1, 4, 30, tzinfo=UTC))
    return venue(db)


def _race(jobs):
    """Run callables at the same instant, each with its own DB session; return outcome codes."""
    barrier = threading.Barrier(len(jobs))
    results: list[str] = []
    lock = threading.Lock()

    def run(job):
        with SessionLocal() as db:
            facility = db.scalar(select(Facility).where(Facility.slug == "smash-it-up"))
            barrier.wait()
            try:
                job(db, facility)
                db.commit()
                outcome = "ok"
            except AppError as exc:
                db.rollback()
                outcome = exc.code
        with lock:
            results.append(outcome)

    threads = [threading.Thread(target=run, args=(job,)) for job in jobs]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=30)
    return results


def _book(court_id, start, actor, minutes=60):
    def job(db, facility):
        engine.create_booking(
            db,
            facility,
            court_id=court_id,
            start_at=start,
            duration_minutes=minutes,
            audience="staff",
            actor=actor,
            source="reception",
            status="confirmed",
            guest_name="Racer",
        )

    return job


def test_parallel_same_slot_single_winner(v):
    results = _race([_book(v.court1.id, ist(2026, 12, 1, 18), v.owner) for _ in range(8)])
    assert results.count("ok") == 1
    assert results.count("slot_unavailable") == 7


def test_parallel_different_courts_both_win(v):
    jobs = [_book(v.court1.id, ist(2026, 12, 1, 18), v.owner) for _ in range(4)]
    jobs += [_book(v.court2.id, ist(2026, 12, 1, 18), v.owner) for _ in range(4)]
    results = _race(jobs)
    assert results.count("ok") == 2


def test_parallel_partially_overlapping_requests(v):
    jobs = [
        _book(v.court1.id, ist(2026, 12, 1, 18), v.owner),
        _book(v.court1.id, ist(2026, 12, 1, 18, 30), v.owner),
        _book(v.court1.id, ist(2026, 12, 1, 17, 30), v.owner, minutes=90),
    ]
    assert _race(jobs).count("ok") == 1


def test_block_and_booking_race_never_both_succeed(v):
    def block(db_, facility):
        facilities.create_block(
            db_,
            facility,
            court_id=v.court1.id,
            start_at=ist(2026, 12, 1, 18),
            end_at=ist(2026, 12, 1, 19),
            reason="maintenance",
            note=None,
            actor=v.owner,
        )

    for _ in range(3):  # repeat: either order may win, but never both
        results = _race([block, _book(v.court1.id, ist(2026, 12, 1, 18), v.owner)])
        assert results.count("ok") == 1, results
        with get_engine().begin() as conn:
            conn.execute(text("TRUNCATE bookings, court_blocks CASCADE"))


def test_exclusion_constraint_serialises_raw_concurrent_inserts(v):
    """Bypass the engine entirely: two raw transactions insert overlapping rows; PostgreSQL makes one wait,
    then rejects it. This is the guarantee that holds even if application code were wrong."""
    outcomes: list[str] = []

    def insert(delay: float, ref: str):
        with get_engine().connect() as conn:
            tx = conn.begin()
            try:
                conn.execute(
                    text(
                        "INSERT INTO bookings (id, facility_id, court_id, reference, guest_name, source, status, "
                        "payment_status, start_at, end_at, duration_minutes, price_paise, discount_paise, total_paise) "
                        "VALUES (:id, :f, :c, :ref, 'raw', 'admin', 'confirmed', 'unpaid', :s, :e, 60, 0, 0, 0)"
                    ),
                    {
                        "id": uuid.uuid4(),
                        "f": v.facility.id,
                        "c": v.court1.id,
                        "ref": ref,
                        "s": ist(2026, 12, 1, 18),
                        "e": ist(2026, 12, 1, 19),
                    },
                )
                time.sleep(delay)  # hold the uncommitted row so the other transaction must wait on it
                tx.commit()
                outcomes.append("ok")
            except Exception as exc:
                tx.rollback()
                outcomes.append(getattr(getattr(exc, "orig", None), "diag", None).constraint_name)

    t1 = threading.Thread(target=insert, args=(0.5, "SIU-RAWAAA"))
    t2 = threading.Thread(target=insert, args=(0.0, "SIU-RAWBBB"))
    t1.start()
    time.sleep(0.1)
    t2.start()
    t1.join()
    t2.join()
    assert sorted(outcomes) == ["ex_bookings_court_no_overlap", "ok"]


def test_final_state_has_no_overlaps(v, db):
    _race([_book(v.court1.id, ist(2026, 12, 1, h), v.owner) for h in (18, 18, 19, 19, 20)])
    rows = db.execute(
        select(Booking.start_at, Booking.end_at)
        .where(Booking.court_id == v.court1.id, Booking.status.in_(("held", "confirmed", "checked_in")))
        .order_by(Booking.start_at)
    ).all()
    assert len(rows) == 3
    for (_s1, e1), (s2, _e2) in pairwise(rows):
        assert e1 <= s2

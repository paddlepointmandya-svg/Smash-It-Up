"""Printed QR codes (permanent DB records, ADR-030) and signed booking links (stateless HMAC, ADR-012).

A printed code is readable and derived from what it opens: the court slug (``/q/court-1``) or the facility slug
for the entrance (``/q/smash-it-up``), then ``<venue>-<court>``, and a random code only when both are taken.
It is created once and never replaced, so a sticker works for the life of the domain. To retire a court,
deactivate the court; there is nothing to reprint.
"""

from __future__ import annotations

import io
import uuid
from typing import Literal

import segno
from sqlalchemy import exists, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core import clock
from app.core.config import get_settings
from app.core.errors import NotFound
from app.core.ids import qr_slug
from app.core.security import sign_value, verify_signed_value
from app.modules.bookings.models import Booking
from app.modules.facilities.models import Court, Facility
from app.modules.qr.models import QrCode

QR_DARK = "#07131C"  # brand navy-black on white: maximum scan reliability
QR_LIGHT = "#FFFFFF"


def target_url(code: str) -> str:
    return f"{get_settings().public_base_url}/q/{code}"


def find_active(db: Session, code: str) -> QrCode | None:
    return db.scalar(select(QrCode).where(QrCode.code == code.strip().lower(), QrCode.is_active.is_(True)))


CODE_MAX_LENGTH = 32  # qr_codes.code


def preferred_codes(facility_slug: str, court_slug: str | None) -> list[str]:
    """Readable codes for a target, best first (ADR-030). Migration 0010 applies the same rule to old codes."""
    wanted = [court_slug, f"{facility_slug}-{court_slug}"] if court_slug else [facility_slug]
    return [c for c in wanted if len(c) <= CODE_MAX_LENGTH]


def _create(db: Session, facility: Facility, *, kind: str, court: Court | None, label: str) -> QrCode:
    readable = preferred_codes(facility.slug, court.slug if court else None)
    candidates = [c for c in readable if not db.scalar(select(exists().where(QrCode.code == c)))]
    candidates += [qr_slug() for _ in range(5)]  # only when every readable code is taken
    for code in candidates:
        qr = QrCode(
            id=uuid.uuid4(),
            facility_id=facility.id,
            court_id=court.id if court else None,
            kind=kind,
            code=code,
            label=label,
            created_at=clock.now(),
        )
        try:
            with db.begin_nested():
                db.add(qr)
                db.flush()
            return qr
        except IntegrityError:
            continue
    raise RuntimeError("could not allocate a unique QR code")


def ensure_default_codes(db: Session, facility: Facility) -> list[QrCode]:
    """One active facility code + one per active court. Idempotent: an existing code is never replaced."""
    created: list[QrCode] = []
    active = list(db.scalars(select(QrCode).where(QrCode.facility_id == facility.id, QrCode.is_active.is_(True))))
    if not any(q.kind == "facility" for q in active):
        created.append(_create(db, facility, kind="facility", court=None, label=f"{facility.name} — Book a court"))
    covered = {q.court_id for q in active if q.kind == "court"}
    courts = db.scalars(
        select(Court).where(Court.facility_id == facility.id, Court.is_active.is_(True)).order_by(Court.display_order)
    )
    for court in courts:
        if court.id not in covered:
            created.append(_create(db, facility, kind="court", court=court, label=f"{court.name} — Scan to book"))
    return created


def list_codes(db: Session, facility_id: uuid.UUID) -> list[QrCode]:
    return list(
        db.scalars(
            select(QrCode)
            .where(QrCode.facility_id == facility_id)
            .order_by(QrCode.is_active.desc(), QrCode.kind.desc(), QrCode.label, QrCode.created_at)
        )
    )


def resolve_scan(db: Session, code: str) -> tuple[QrCode, Facility, Court | None]:
    qr = find_active(db, code)
    if qr is None:
        raise NotFound("This QR code is no longer active. Please ask reception.", code="qr_inactive")
    db.execute(
        update(QrCode).where(QrCode.id == qr.id).values(scan_count=QrCode.scan_count + 1, last_scanned_at=clock.now())
    )
    facility = db.get(Facility, qr.facility_id)
    court = db.get(Court, qr.court_id) if qr.court_id else None
    assert facility is not None
    return qr, facility, court


def get_code(db: Session, facility_id: uuid.UUID, qr_id: uuid.UUID) -> QrCode:
    qr = db.scalar(select(QrCode).where(QrCode.id == qr_id, QrCode.facility_id == facility_id))
    if qr is None:
        raise NotFound("QR code not found.")
    return qr


# --- booking links (stateless, signed) --------------------------------------------------------------------
def booking_token(booking_id: uuid.UUID) -> str:
    return sign_value(str(booking_id), purpose="booking-view")


def verify_booking_token(booking: Booking, token: str | None) -> bool:
    return verify_signed_value(str(booking.id), token, purpose="booking-view")


def booking_url(booking: Booking) -> str:
    return f"{get_settings().public_base_url}/booking/{booking.reference}?k={booking_token(booking.id)}"


# --- rendering --------------------------------------------------------------------------------------------
def render(data: str, fmt: Literal["svg", "png"] = "svg", scale: int = 10) -> bytes:
    # "q" (25% recovery): a printed sticker keeps scanning when it is scuffed, wet or partly covered.
    qr = segno.make(data, error="q", micro=False)  # never a Micro QR: many phone cameras can't read them
    buffer = io.BytesIO()
    qr.save(buffer, kind=fmt, scale=max(1, min(scale, 40)), border=2, dark=QR_DARK, light=QR_LIGHT)
    return buffer.getvalue()

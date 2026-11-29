"""Canonical venue setup — used by the CLI (`courtos seed`) and by tests, so they never drift apart.

Values marked PLACEHOLDER must be confirmed by the owner before go-live (docs/PRODUCT_REQUIREMENTS.md §5).
"""

from __future__ import annotations

from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.facilities.models import Facility
from app.modules.identity import service as identity
from app.modules.identity.models import User

DEFAULT_FACILITY = {
    "slug": "smash-it-up",
    "name": "Smash It Up",
    "legal_name": "KVS Ventures",
    "timezone": "Asia/Kolkata",
    "currency": "INR",
    "country": "IN",
}


@dataclass
class SeedResult:
    facility: Facility
    owner: User | None = None
    created: list[str] = field(default_factory=list)


def seed_facility(db: Session, overrides: dict[str, object] | None = None) -> tuple[Facility, bool]:
    values = {**DEFAULT_FACILITY, **(overrides or {})}
    facility = db.scalar(select(Facility).where(Facility.slug == values["slug"]))
    if facility is not None:
        return facility, False
    facility = Facility(**values)
    db.add(facility)
    db.flush()
    return facility, True


def ensure_owner(db: Session, *, email: str, password: str, full_name: str = "Owner") -> tuple[User, bool]:
    existing = db.scalar(select(User).where(User.email == email.strip().lower()))
    if existing is not None:
        return existing, False
    user = identity.create_staff(
        db, actor=None, email=email, full_name=full_name, password=password, role_codes=["owner"]
    )
    return user, True


def seed_base(
    db: Session, *, owner_email: str | None = None, owner_password: str | None = None, owner_name: str = "Owner"
) -> SeedResult:
    """Idempotent: RBAC + facility (+ courts, hours, pricing, policy and QR codes once Phase 2 is present)."""
    identity.sync_rbac(db)
    facility, created = seed_facility(db)
    result = SeedResult(facility=facility, created=["facility"] if created else [])
    try:
        from app.seed_venue import seed_venue  # Phase 2+: courts, hours, pricing, policy, QR codes

        result.created.extend(seed_venue(db, facility))
    except ModuleNotFoundError:
        pass
    if owner_email and owner_password:
        result.owner, made = ensure_owner(db, email=owner_email, password=owner_password, full_name=owner_name)
        if made:
            result.created.append("owner")
    db.flush()
    return result

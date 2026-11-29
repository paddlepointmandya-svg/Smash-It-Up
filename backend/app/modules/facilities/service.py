"""Facility lookup (Phase 1). Courts, hours, blocks and pricing are added in Phase 2."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import NotFound
from app.modules.facilities.models import Facility


def get_facility_by_slug(db: Session, slug: str) -> Facility:
    facility = db.scalar(select(Facility).where(Facility.slug == slug, Facility.is_active.is_(True)))
    if facility is None:
        raise NotFound("Facility not found.", code="facility_not_found")
    return facility


def resolve_facility(db: Session, slug: str | None) -> Facility:
    return get_facility_by_slug(db, slug or get_settings().default_facility_slug)

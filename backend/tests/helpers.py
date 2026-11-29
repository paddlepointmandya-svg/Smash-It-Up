"""Shared test helpers for booking-engine tests."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.timeutil import zone
from app.modules.audit.service import Actor
from app.modules.customers.models import Customer
from app.modules.customers.service import get_or_create_by_phone
from app.modules.facilities.models import Court, Facility
from app.modules.identity.models import User

IST = zone("Asia/Kolkata")


def ist(y: int, m: int, d: int, hh: int, mm: int = 0) -> datetime:
    return datetime(y, m, d, hh, mm, tzinfo=IST)


@dataclass
class Venue:
    facility: Facility
    court1: Court
    court2: Court
    owner: Actor

    def customer(self, db: Session, phone: str = "+919876543210", name: str = "Asha") -> Customer:
        customer, _ = get_or_create_by_phone(db, phone, full_name=name)
        db.flush()
        return customer


def venue(db: Session) -> Venue:
    facility = db.scalar(select(Facility).where(Facility.slug == "smash-it-up"))
    courts = list(db.scalars(select(Court).where(Court.facility_id == facility.id).order_by(Court.display_order)))
    owner = db.scalar(select(User).where(User.email == "owner@smashitup.in"))
    return Venue(facility=facility, court1=courts[0], court2=courts[1], owner=Actor("user", owner.id))

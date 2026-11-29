"""Customer profiles: phone normalisation, upsert-by-phone, search."""

from __future__ import annotations

import uuid

import phonenumbers
from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core import clock
from app.core.config import get_settings
from app.core.errors import NotFound, RuleViolation
from app.modules.customers.models import Customer


def normalize_phone(raw: str, region: str | None = None) -> str:
    """Return E.164 (e.g. +919876543210) or raise ``invalid_phone``. Defaults to India for local numbers."""
    try:
        number = phonenumbers.parse(raw.strip(), region or get_settings().default_phone_region)
    except phonenumbers.NumberParseException as exc:
        raise RuleViolation("Enter a valid mobile number.", code="invalid_phone") from exc
    if not phonenumbers.is_valid_number(number):
        raise RuleViolation("Enter a valid mobile number.", code="invalid_phone")
    return phonenumbers.format_number(number, phonenumbers.PhoneNumberFormat.E164)


def mask_phone(e164: str | None) -> str | None:
    if not e164:
        return None
    if len(e164) <= 7:
        return "*" * len(e164)
    return e164[:3] + "*" * (len(e164) - 7) + e164[-4:]


def get_or_create_by_phone(
    db: Session,
    phone_e164: str,
    *,
    full_name: str | None = None,
    email: str | None = None,
    source: str = "online",
) -> tuple[Customer, bool]:
    """Race-safe upsert (INSERT … ON CONFLICT DO NOTHING). Fills a missing name, never overwrites one."""
    name = full_name.strip() if full_name and full_name.strip() else None
    new_id = db.scalar(
        insert(Customer)
        .values(
            id=uuid.uuid4(),
            phone_e164=phone_e164,
            full_name=name,
            email=email,
            source=source,
            created_at=clock.now(),
            updated_at=clock.now(),
        )
        .on_conflict_do_nothing(index_elements=["phone_e164"])
        .returning(Customer.id)
    )
    customer = db.scalar(select(Customer).where(Customer.phone_e164 == phone_e164))
    assert customer is not None
    if new_id is None and name and not customer.full_name:
        customer.full_name = name
    if new_id is None and email and not customer.email:
        customer.email = email
    return customer, new_id is not None


def get_customer(db: Session, customer_id: uuid.UUID) -> Customer:
    customer = db.get(Customer, customer_id)
    if customer is None:
        raise NotFound("Customer not found.")
    return customer


def search_customers(db: Session, q: str | None, *, limit: int, offset: int) -> tuple[list[Customer], int]:
    stmt = select(Customer)
    if q and q.strip():
        term = q.strip()
        digits = "".join(ch for ch in term if ch.isdigit())
        conds = [Customer.full_name.ilike(f"%{term}%"), Customer.email.ilike(f"%{term}%")]
        if len(digits) >= 3:
            conds.append(Customer.phone_e164.like(f"%{digits}%"))
        stmt = stmt.where(or_(*conds))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Customer.updated_at.desc()).limit(limit).offset(offset)).all()
    return list(rows), total

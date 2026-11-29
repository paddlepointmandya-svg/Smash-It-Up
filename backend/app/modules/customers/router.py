"""Customer administration (reception CRM basics; full CRM in Phase 6)."""

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from app.modules.audit.service import record as audit
from app.modules.bookings.models import Booking
from app.modules.commerce.models import Sale
from app.modules.customers import service
from app.modules.customers.models import Customer
from app.modules.identity.deps import DbSession, Perm

router = APIRouter(prefix="/admin", tags=["admin · customers"])


class CustomerOut(BaseModel):
    id: uuid.UUID
    phone_e164: str
    full_name: str | None
    email: str | None
    notes: str | None
    is_blocked: bool
    marketing_opt_in: bool
    whatsapp_opt_in: bool
    source: str
    created_at: datetime


class CustomerDetailOut(CustomerOut):
    bookings_count: int
    visits_count: int
    lifetime_spend_paise: int
    last_visit_at: datetime | None


class CustomerPage(BaseModel):
    items: list[CustomerOut]
    total: int


class CustomerIn(BaseModel):
    phone: str = Field(min_length=6, max_length=20)
    full_name: str | None = Field(default=None, max_length=120)
    email: str | None = Field(default=None, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    notes: str | None = Field(default=None, max_length=2000)


class CustomerPatch(BaseModel):
    full_name: str | None = Field(default=None, max_length=120)
    email: str | None = Field(default=None, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    notes: str | None = Field(default=None, max_length=2000)
    is_blocked: bool | None = None


def _out(c: Customer) -> CustomerOut:
    return CustomerOut.model_validate(c, from_attributes=True)


@router.get("/customers", response_model=CustomerPage)
def list_customers(
    db: DbSession,
    _: Perm("customers.view"),
    q: Annotated[str | None, Query(max_length=60)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> CustomerPage:
    rows, total = service.search_customers(db, q, limit=limit, offset=offset)
    return CustomerPage(items=[_out(c) for c in rows], total=total)


@router.post("/customers", response_model=CustomerOut, status_code=201)
def create_customer(body: CustomerIn, db: DbSession, principal: Perm("customers.manage")) -> CustomerOut:
    customer, created = service.get_or_create_by_phone(
        db, service.normalize_phone(body.phone), full_name=body.full_name, email=body.email, source="reception"
    )
    if body.notes:
        customer.notes = body.notes
    audit(
        db,
        action="customer.created" if created else "customer.matched",
        entity_type="customer",
        entity_id=customer.id,
        actor=principal.actor,
    )
    db.commit()
    return _out(customer)


@router.get("/customers/{customer_id}", response_model=CustomerDetailOut)
def get_customer(customer_id: uuid.UUID, db: DbSession, _: Perm("customers.view")) -> CustomerDetailOut:
    customer = service.get_customer(db, customer_id)
    bookings = db.scalar(select(func.count()).select_from(Booking).where(Booking.customer_id == customer.id)) or 0
    visits = (
        db.scalar(
            select(func.count())
            .select_from(Booking)
            .where(Booking.customer_id == customer.id, Booking.status.in_(("checked_in", "completed")))
        )
        or 0
    )
    spend = (
        db.scalar(
            select(func.coalesce(func.sum(Sale.paid_paise - Sale.refunded_paise), 0)).where(
                Sale.customer_id == customer.id
            )
        )
        or 0
    )
    last = db.scalar(
        select(func.max(Booking.start_at)).where(
            Booking.customer_id == customer.id, Booking.status.in_(("checked_in", "completed"))
        )
    )
    return CustomerDetailOut(
        **_out(customer).model_dump(),
        bookings_count=bookings,
        visits_count=visits,
        lifetime_spend_paise=int(spend),
        last_visit_at=last,
    )


@router.patch("/customers/{customer_id}", response_model=CustomerOut)
def update_customer(
    customer_id: uuid.UUID, body: CustomerPatch, db: DbSession, principal: Perm("customers.manage")
) -> CustomerOut:
    customer = service.get_customer(db, customer_id)
    changes = body.model_dump(exclude_unset=True)
    for key, value in changes.items():
        setattr(customer, key, value)
    audit(
        db,
        action="customer.updated",
        entity_type="customer",
        entity_id=customer.id,
        actor=principal.actor,
        details={k: (v if k != "notes" else "updated") for k, v in changes.items()},
    )
    db.commit()
    return _out(customer)

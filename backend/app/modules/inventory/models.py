"""Inventory: products with a stock ledger, and rental equipment.

Invariants (enforced by the database, not just the service):
* ``products.stock_qty`` never goes below zero for stock-tracked products (CHECK), and every change to it
  writes one append-only ``stock_movements`` row whose ``balance_after`` equals the new ``stock_qty``.
* A rental asset can be out with at most one rental at a time (partial UNIQUE index on open rentals).
* Selling and renting go through ``sales``/``payments`` like court bookings; deposits are held money, not
  revenue, so they live on the rental (``deposit_status``) and only become a sale line if kept.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import BigInteger, Boolean, CheckConstraint, ForeignKey, Index, Integer, String, Text, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.core import clock
from app.models.base import Base, Timestamps, UUIDPk, check_in

PRODUCT_CATEGORIES = ("shuttles", "equipment", "accessories", "drinks", "snacks", "other")
MOVEMENT_KINDS = ("opening", "purchase", "sale", "return", "adjustment", "count", "damaged")
# "racket" stays for the badminton courts that are planned; a pickleball paddle is its own kind.
ASSET_KINDS = ("paddle", "racket", "shoes", "net", "machine", "other")
# available = in the store room, ready; damaged = reported, waiting for repair; in_repair = with the stringer/repairer.
ASSET_STATUSES = ("available", "rented", "damaged", "in_repair", "retired")
ASSET_EVENT_KINDS = (
    "added",
    "rented",
    "returned",
    "damaged",
    "sent_for_repair",
    "repaired",
    "restrung",
    "retired",
    "lost",
    "back_in_service",
    "note",
)
RENTAL_STATUSES = ("out", "returned", "lost")
DEPOSIT_STATUSES = ("none", "held", "returned", "kept")
DEPOSIT_METHODS = ("cash", "upi", "card", "other")


class Product(UUIDPk, Timestamps, Base):
    __tablename__ = "products"
    __table_args__ = (
        CheckConstraint(check_in("category", PRODUCT_CATEGORIES), name="category"),
        CheckConstraint("price_paise >= 0", name="price"),
        CheckConstraint("cost_paise IS NULL OR cost_paise >= 0", name="cost"),
        CheckConstraint("gst_rate_bps BETWEEN 0 AND 2800", name="gst_rate"),
        CheckConstraint("NOT track_stock OR stock_qty >= 0", name="stock_non_negative"),
        CheckConstraint("reorder_level >= 0", name="reorder_level"),
        Index("uq_products_facility_sku", "facility_id", text("lower(sku)"), unique=True),
    )

    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id", ondelete="RESTRICT"), index=True)
    sku: Mapped[str] = mapped_column(String(32))
    name: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(20))
    price_paise: Mapped[int] = mapped_column(BigInteger)  # selling price, GST inclusive
    cost_paise: Mapped[int | None] = mapped_column(BigInteger)  # last purchase cost per unit (for stock value)
    gst_rate_bps: Mapped[int] = mapped_column(Integer, default=1800, server_default=text("1800"))
    track_stock: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    stock_qty: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    reorder_level: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))


class StockMovement(UUIDPk, Base):
    """Append-only stock ledger (an UPDATE/DELETE trigger rejects changes — see migration 0005)."""

    __tablename__ = "stock_movements"
    __table_args__ = (
        CheckConstraint(check_in("kind", MOVEMENT_KINDS), name="kind"),
        CheckConstraint("quantity_delta <> 0", name="non_zero"),
        CheckConstraint("balance_after >= 0", name="balance"),
        CheckConstraint("unit_cost_paise IS NULL OR unit_cost_paise >= 0", name="unit_cost"),
        Index("ix_stock_movements_product_created", "product_id", "created_at"),
        Index("ix_stock_movements_facility_created", "facility_id", "created_at"),
    )

    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id", ondelete="RESTRICT"))
    product_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("products.id", ondelete="RESTRICT"))
    kind: Mapped[str] = mapped_column(String(16))
    quantity_delta: Mapped[int] = mapped_column(Integer)
    balance_after: Mapped[int] = mapped_column(Integer)
    unit_cost_paise: Mapped[int | None] = mapped_column(BigInteger)
    reason: Mapped[str | None] = mapped_column(String(200))
    sale_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sales.id", ondelete="RESTRICT"), index=True)
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(default=clock.now, server_default=func.now())


class RentalAsset(UUIDPk, Timestamps, Base):
    __tablename__ = "rental_assets"
    __table_args__ = (
        CheckConstraint(check_in("kind", ASSET_KINDS), name="kind"),
        CheckConstraint(check_in("status", ASSET_STATUSES), name="status"),
        CheckConstraint(
            "rate_paise >= 0 AND deposit_paise >= 0 AND coalesce(purchase_cost_paise, 0) >= 0", name="money"
        ),
        CheckConstraint("status <> 'rented' OR for_rent", name="rented_is_rentable"),
        Index("uq_rental_assets_facility_code", "facility_id", text("lower(code)"), unique=True),
    )

    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id", ondelete="RESTRICT"), index=True)
    code: Mapped[str] = mapped_column(String(24))  # the tag stuck on the racket, e.g. "R-01"
    name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(16))
    rate_paise: Mapped[int] = mapped_column(BigInteger)  # per rental, GST inclusive
    deposit_paise: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"))
    status: Mapped[str] = mapped_column(String(16), default="available", server_default="available")
    # False for venue equipment that is tracked but never rented out (nets, ball machine, coaching rackets).
    for_rent: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    purchased_on: Mapped[date | None]
    purchase_cost_paise: Mapped[int | None] = mapped_column(BigInteger)
    notes: Mapped[str | None] = mapped_column(Text)


class AssetEvent(UUIDPk, Base):
    """Append-only equipment history: damage, repairs, restringing, retirement (trigger in migration 0005)."""

    __tablename__ = "asset_events"
    __table_args__ = (
        CheckConstraint(check_in("kind", ASSET_EVENT_KINDS), name="kind"),
        CheckConstraint("cost_paise IS NULL OR cost_paise >= 0", name="cost"),
        Index("ix_asset_events_asset_created", "asset_id", "created_at"),
        Index("ix_asset_events_facility_created", "facility_id", "created_at"),
    )

    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id", ondelete="RESTRICT"))
    asset_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("rental_assets.id", ondelete="RESTRICT"))
    kind: Mapped[str] = mapped_column(String(20))
    status_after: Mapped[str] = mapped_column(String(16))
    cost_paise: Mapped[int | None] = mapped_column(BigInteger)
    note: Mapped[str | None] = mapped_column(String(200))
    rental_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("rentals.id", ondelete="RESTRICT"))
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(default=clock.now, server_default=func.now())


class Rental(UUIDPk, Timestamps, Base):
    __tablename__ = "rentals"
    __table_args__ = (
        CheckConstraint(check_in("status", RENTAL_STATUSES), name="status"),
        CheckConstraint(check_in("deposit_status", DEPOSIT_STATUSES), name="deposit_status"),
        CheckConstraint(
            f"deposit_method IS NULL OR {check_in('deposit_method', DEPOSIT_METHODS)}", name="deposit_method"
        ),
        CheckConstraint("fee_paise >= 0 AND deposit_paise >= 0 AND extra_charge_paise >= 0", name="money"),
        CheckConstraint("(deposit_paise = 0) = (deposit_status = 'none')", name="deposit_consistent"),
        CheckConstraint("status = 'out' OR returned_at IS NOT NULL", name="closed_has_time"),
        # One open rental per asset, even under concurrent checkouts.
        Index("uq_rentals_open_asset", "asset_id", unique=True, postgresql_where=text("status = 'out'")),
        Index("ix_rentals_facility_status", "facility_id", "status"),
    )

    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id", ondelete="RESTRICT"))
    asset_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("rental_assets.id", ondelete="RESTRICT"), index=True)
    sale_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sales.id", ondelete="RESTRICT"), index=True)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("customers.id", ondelete="RESTRICT"))
    booking_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("bookings.id", ondelete="SET NULL"))
    renter_name: Mapped[str] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(16), default="out", server_default="out")
    fee_paise: Mapped[int] = mapped_column(BigInteger)
    extra_charge_paise: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"))
    deposit_paise: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"))
    deposit_status: Mapped[str] = mapped_column(String(16), default="none", server_default="none")
    deposit_method: Mapped[str | None] = mapped_column(String(16))
    out_at: Mapped[datetime] = mapped_column(default=clock.now, server_default=func.now())
    due_at: Mapped[datetime | None]
    returned_at: Mapped[datetime | None]
    return_note: Mapped[str | None] = mapped_column(String(200))
    out_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    returned_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

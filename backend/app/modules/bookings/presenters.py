"""ORM → API model builders. All customer-facing times are converted to the facility timezone (+05:30)."""

from __future__ import annotations

import uuid
from datetime import datetime
from urllib.parse import quote_plus
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.config import get_settings
from app.core.money import percent_of
from app.core.timeutil import zone
from app.modules.bookings.availability import CourtDay
from app.modules.bookings.live import PUBLIC_STATE, BoardEntry, CourtBoard
from app.modules.bookings.models import Booking, BookingStatusHistory
from app.modules.bookings.schemas import (
    AdminBookingOut,
    AvailabilityOut,
    BoardEntryOut,
    BookingOut,
    CourtAvailabilityOut,
    CourtBoardOut,
    CourtRef,
    CourtStatusOut,
    FacilityPublicOut,
    OccupancyOut,
    PaymentOut,
    PublicPolicyOut,
    SlotOut,
    StatusChangeOut,
    WindowOut,
)
from app.modules.bookings.service import cancellation_refund_percent, change_deadline, customer_can_cancel
from app.modules.commerce.models import Payment, Refund, Sale
from app.modules.commerce.schemas import refund_out
from app.modules.commerce.service import balances
from app.modules.customers.models import Customer
from app.modules.customers.service import mask_phone
from app.modules.facilities.models import Court, Facility
from app.modules.facilities.policy import BookingPolicy
from app.modules.qr.service import booking_url

VIEWABLE = ("confirmed", "checked_in", "completed")
DEAD = ("cancelled", "expired", "no_show")  # nothing is collectable on these


def local(dt: datetime | None, tz: ZoneInfo) -> datetime | None:
    return dt.astimezone(tz) if dt is not None else None


def court_ref(court: Court) -> CourtRef:
    return CourtRef(id=court.id, code=court.code, slug=court.slug, name=court.name, sport=court.sport)


class BookingPresenter:
    """Caches courts/customers/sales per request to avoid N+1 queries on lists."""

    def __init__(
        self, db: Session, facility: Facility, policy: BookingPolicy, *, show_customer_contact: bool = False
    ) -> None:
        """``show_customer_contact``: full phone numbers only for viewers holding ``customers.view``."""
        self.db, self.facility, self.policy = db, facility, policy
        self.show_customer_contact = show_customer_contact
        self.tz = zone(facility.timezone)
        self._courts: dict[uuid.UUID, Court] = {}
        self._customers: dict[uuid.UUID, Customer] = {}
        self._sales: dict[uuid.UUID, Sale] = {}

    def preload(self, bookings: list[Booking]) -> None:
        court_ids = {b.court_id for b in bookings} - set(self._courts)
        customer_ids = {b.customer_id for b in bookings if b.customer_id} - set(self._customers)
        sale_ids = {b.sale_id for b in bookings if b.sale_id} - set(self._sales)
        if court_ids:
            self._courts.update({c.id: c for c in self.db.scalars(select(Court).where(Court.id.in_(court_ids)))})
        if customer_ids:
            rows = self.db.scalars(select(Customer).where(Customer.id.in_(customer_ids)))
            self._customers.update({c.id: c for c in rows})
        if sale_ids:
            self._sales.update({s.id: s for s in self.db.scalars(select(Sale).where(Sale.id.in_(sale_ids)))})

    def _base(self, b: Booking) -> dict:
        self.preload([b])
        court = self._courts[b.court_id]
        customer = self._customers.get(b.customer_id) if b.customer_id else None
        sale = self._sales.get(b.sale_id) if b.sale_id else None
        bal = balances(sale) if sale else None
        now = clock.now()
        deadline = change_deadline(b, self.policy)
        movable = b.status == "held" or (b.status == "confirmed" and now <= deadline)
        can_cancel = customer_can_cancel(b, self.policy, now=now)
        refund_percent = cancellation_refund_percent(b, self.policy, now=now) if can_cancel else 0
        return {
            "id": b.id,
            "reference": b.reference,
            "status": b.status,
            "payment_status": b.payment_status,
            "source": b.source,
            "court": court_ref(court),
            "start_at": local(b.start_at, self.tz),
            "end_at": local(b.end_at, self.tz),
            "duration_minutes": b.duration_minutes,
            "price_paise": b.price_paise,
            "discount_paise": b.discount_paise,
            "total_paise": b.total_paise,
            "paid_paise": bal.net_paid if bal else 0,
            "balance_paise": 0 if b.status in DEAD else (bal.balance_due if bal else b.total_paise),
            "refund_due_paise": bal.refund_due if bal else 0,
            "refund_pending_paise": bal.pending_refund if bal else 0,
            "hold_expires_at": local(b.hold_expires_at, self.tz) if b.status == "held" else None,
            "customer_name": (customer.full_name if customer else None) or b.guest_name,
            "customer_phone_masked": mask_phone(customer.phone_e164) if customer else None,
            "can_cancel": can_cancel,
            "can_reschedule": movable and self.policy.customer_can_reschedule,
            # What a cancellation right now would return (60 % ≥ 24 h before start, 0 % later, for Smash It Up).
            "refund_if_cancelled_percent": refund_percent,
            "refund_if_cancelled_paise": percent_of(bal.net_paid, refund_percent) if bal and can_cancel else 0,
            "change_deadline": local(deadline, self.tz) if b.status == "confirmed" else None,
            "view_url": booking_url(b) if b.status in VIEWABLE else None,
            "created_at": local(b.created_at, self.tz),
        }

    def customer(self, b: Booking) -> BookingOut:
        return BookingOut(**self._base(b))

    def admin(self, b: Booking, *, details: bool = False) -> AdminBookingOut:
        data = self._base(b)
        customer = self._customers.get(b.customer_id) if b.customer_id else None
        sale = self._sales.get(b.sale_id) if b.sale_id else None
        data.update(
            customer_id=b.customer_id,
            customer_phone=customer.phone_e164 if customer and self.show_customer_contact else None,
            guest_name=b.guest_name,
            notes=b.notes,
            customer_note=b.customer_note,
            sale_id=b.sale_id,
            sale_number=sale.number if sale else None,
            checked_in_at=local(b.checked_in_at, self.tz),
            checked_out_at=local(b.checked_out_at, self.tz),
            cancelled_at=local(b.cancelled_at, self.tz),
            cancel_reason=b.cancel_reason,
            reschedule_count=b.reschedule_count,
        )
        if details:
            data["history"] = [
                StatusChangeOut(
                    from_status=h.from_status,
                    to_status=h.to_status,
                    changed_at=local(h.changed_at, self.tz),
                    actor_type=h.actor_type,
                    reason=h.reason,
                )
                for h in self.db.scalars(
                    select(BookingStatusHistory)
                    .where(BookingStatusHistory.booking_id == b.id)
                    .order_by(BookingStatusHistory.id)
                )
            ]
            if b.sale_id:
                data["payments"] = [
                    PaymentOut(
                        id=p.id,
                        provider=p.provider,
                        method=p.method,
                        status=p.status,
                        amount_paise=p.amount_paise,
                        reference=p.reference,
                        captured_at=local(p.captured_at, self.tz),
                        created_at=local(p.created_at, self.tz),
                    )
                    for p in self.db.scalars(
                        select(Payment).where(Payment.sale_id == b.sale_id).order_by(Payment.created_at)
                    )
                ]
                data["refunds"] = [
                    refund_out(r, p, self.tz)
                    for r, p in self.db.execute(
                        select(Refund, Payment)
                        .join(Payment, Payment.id == Refund.payment_id)
                        .where(Refund.sale_id == b.sale_id)
                        .order_by(Refund.created_at)
                    ).all()
                ]
        return AdminBookingOut(**data)


def availability_out(
    facility: Facility, policy: BookingPolicy, day, duration: int, days: list[CourtDay], *, staff: bool
) -> AvailabilityOut:
    tz = zone(facility.timezone)
    return AvailabilityOut(
        date=day,
        duration_minutes=duration,
        granularity_minutes=policy.slot_granularity_minutes,
        timezone=facility.timezone,
        generated_at=local(clock.now(), tz),
        courts=[
            CourtAvailabilityOut(
                court=court_ref(cd.court),
                open_windows=[WindowOut(start_at=s, end_at=e) for s, e in cd.open_windows],
                slots=[
                    SlotOut(
                        start_at=local(s.start_at, tz),
                        end_at=local(s.end_at, tz),
                        available=s.available,
                        reason=s.reason,
                        price_paise=s.price_paise,
                        labels=list(s.labels),
                    )
                    for s in cd.slots
                ],
                occupancy=[
                    OccupancyOut(
                        start_at=local(o.start_at, tz),
                        end_at=local(o.end_at, tz),
                        kind=o.kind,
                        booking_id=o.booking_id if staff else None,
                        status=o.status if staff else None,
                    )
                    for o in cd.occupancy
                ],
            )
            for cd in days
        ],
    )


def _entry(e: BoardEntry, tz: ZoneInfo) -> BoardEntryOut:
    b = e.booking
    return BoardEntryOut(
        booking_id=b.id,
        reference=b.reference,
        status=b.status,
        payment_status=b.payment_status,
        start_at=local(b.start_at, tz),
        end_at=local(b.end_at, tz),
        customer_name=e.customer_name,
        total_paise=b.total_paise,
    )


def board_out(board: CourtBoard, tz: ZoneInfo) -> CourtBoardOut:
    return CourtBoardOut(
        court=court_ref(board.court),
        state=board.state,
        until=local(board.until, tz),
        next_free_at=local(board.next_free_at, tz),
        current=_entry(board.current, tz) if board.current else None,
        upcoming=[_entry(e, tz) for e in board.upcoming],
        today=[_entry(e, tz) for e in board.today],
    )


def public_status(board: CourtBoard, tz: ZoneInfo) -> CourtStatusOut:
    return CourtStatusOut(
        court=court_ref(board.court),
        state=PUBLIC_STATE[board.state],  # type: ignore[arg-type]
        until=local(board.until, tz),
        next_free_at=local(board.next_free_at, tz),
    )


def facility_public(facility: Facility, courts: list[Court], policy: BookingPolicy) -> FacilityPublicOut:
    address = [
        p
        for p in (
            facility.address_line1,
            facility.address_line2,
            ", ".join(x for x in (facility.city, facility.state, facility.postal_code) if x),
        )
        if p
    ]
    if facility.latitude is not None and facility.longitude is not None:
        maps = f"https://www.google.com/maps/dir/?api=1&destination={facility.latitude},{facility.longitude}"
    elif address:
        destination = quote_plus(f"{facility.name}, {', '.join(address)}")
        maps = f"https://www.google.com/maps/dir/?api=1&destination={destination}"
    else:
        maps = None
    return FacilityPublicOut(
        slug=facility.slug,
        name=facility.name,
        legal_name=facility.legal_name,
        timezone=facility.timezone,
        currency=facility.currency,
        phone=facility.phone,
        email=facility.email,
        address=address,
        maps_url=maps,
        courts=[court_ref(c) for c in courts if c.online_booking_enabled],
        online_booking_enabled=get_settings().online_booking_enabled,
        policy=PublicPolicyOut(
            **policy.model_dump(
                include={
                    "allowed_durations",
                    "slot_granularity_minutes",
                    "max_advance_days",
                    "hold_minutes",
                    "cancellation_cutoff_minutes",
                    "refund_percent_before_cutoff",
                    "refund_percent_after_cutoff",
                    "late_cancellation_allowed",
                    "customer_can_reschedule",
                }
            )
        ),
    )

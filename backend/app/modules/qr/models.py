"""Printed QR codes (facility / per-court). Permanent once created (ADR-030); scans are counted.

``rotated_from_id`` is a legacy column from the old rotation feature (ADR-012) and is no longer written.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import BigInteger, Boolean, CheckConstraint, ForeignKey, Index, String, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.core import clock
from app.models.base import Base, UUIDPk

QR_KINDS = ("facility", "court")


class QrCode(UUIDPk, Base):
    __tablename__ = "qr_codes"
    __table_args__ = (
        CheckConstraint(
            "(kind = 'court' AND court_id IS NOT NULL) OR (kind = 'facility' AND court_id IS NULL)",
            name="kind_target",
        ),
        Index(
            "uq_qr_codes_active_target",
            "facility_id",
            "kind",
            "court_id",
            unique=True,
            postgresql_nulls_not_distinct=True,
            postgresql_where=text("is_active"),
        ),
    )

    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id", ondelete="CASCADE"))
    court_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("courts.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(16))
    code: Mapped[str] = mapped_column(String(32), unique=True)
    label: Mapped[str] = mapped_column(String(120))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    scan_count: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"))
    last_scanned_at: Mapped[datetime | None]
    rotated_from_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("qr_codes.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(default=clock.now, server_default=func.now())
    deactivated_at: Mapped[datetime | None]

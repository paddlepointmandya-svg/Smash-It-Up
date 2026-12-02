"""Booking lookups (ADR-027): one row per OTP-free "show me my bookings" attempt, for rate limiting.

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-01 20:38:51.921714+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "booking_lookups",
        sa.Column("facility_id", sa.UUID(), nullable=False),
        sa.Column("phone_e164", sa.String(length=20), nullable=False),
        sa.Column("ip", sa.String(length=64), nullable=True),
        sa.Column("found", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.ForeignKeyConstraint(
            ["facility_id"],
            ["facilities.id"],
            name=op.f("fk_booking_lookups_facility_id_facilities"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_booking_lookups")),
    )
    op.create_index("ix_booking_lookups_ip_created", "booking_lookups", ["ip", "created_at"], unique=False)
    op.create_index("ix_booking_lookups_phone_created", "booking_lookups", ["phone_e164", "created_at"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_booking_lookups_phone_created", table_name="booking_lookups")
    op.drop_index("ix_booking_lookups_ip_created", table_name="booking_lookups")
    op.drop_table("booking_lookups")

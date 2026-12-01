"""Expenses and day closes (ADR-026): money out, and the nightly cash count per business date.

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-01 19:32:37.604580+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "day_closes",
        sa.Column("facility_id", sa.UUID(), nullable=False),
        sa.Column("business_date", sa.Date(), nullable=False),
        sa.Column("opening_float_paise", sa.BigInteger(), nullable=False),
        sa.Column("expected_cash_paise", sa.BigInteger(), nullable=False),
        sa.Column("counted_cash_paise", sa.BigInteger(), nullable=False),
        sa.Column("difference_paise", sa.BigInteger(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("closed_by_user_id", sa.UUID(), nullable=True),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "counted_cash_paise >= 0 AND opening_float_paise >= 0", name=op.f("ck_day_closes_non_negative")
        ),
        sa.CheckConstraint(
            "difference_paise = counted_cash_paise - expected_cash_paise", name=op.f("ck_day_closes_difference")
        ),
        sa.CheckConstraint("note IS NOT NULL OR difference_paise = 0", name=op.f("ck_day_closes_explained")),
        sa.ForeignKeyConstraint(
            ["closed_by_user_id"], ["users.id"], name=op.f("fk_day_closes_closed_by_user_id_users"), ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["facility_id"], ["facilities.id"], name=op.f("fk_day_closes_facility_id_facilities"), ondelete="RESTRICT"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_day_closes")),
        sa.UniqueConstraint("facility_id", "business_date", name="uq_day_closes_facility_date"),
    )
    op.create_table(
        "expenses",
        sa.Column("facility_id", sa.UUID(), nullable=False),
        sa.Column("spent_on", sa.Date(), nullable=False),
        sa.Column("category", sa.String(length=20), nullable=False),
        sa.Column("method", sa.String(length=16), nullable=False),
        sa.Column("amount_paise", sa.BigInteger(), nullable=False),
        sa.Column("payee", sa.String(length=120), nullable=True),
        sa.Column("note", sa.String(length=300), nullable=True),
        sa.Column("reference", sa.String(length=100), nullable=True),
        sa.Column("from_drawer", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("created_by_user_id", sa.UUID(), nullable=True),
        sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("voided_by_user_id", sa.UUID(), nullable=True),
        sa.Column("void_reason", sa.String(length=200), nullable=True),
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "category IN ('rent', 'salary', 'electricity', 'water', 'internet', 'shuttles', 'equipment', 'maintenance', 'marketing', 'fees', 'other')",
            name=op.f("ck_expenses_category"),
        ),
        sa.CheckConstraint(
            "method IN ('cash', 'upi', 'card', 'bank_transfer', 'other')", name=op.f("ck_expenses_method")
        ),
        sa.CheckConstraint("amount_paise > 0", name=op.f("ck_expenses_positive_amount")),
        sa.CheckConstraint("voided_at IS NULL OR void_reason IS NOT NULL", name=op.f("ck_expenses_void_has_reason")),
        sa.ForeignKeyConstraint(
            ["created_by_user_id"], ["users.id"], name=op.f("fk_expenses_created_by_user_id_users"), ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["facility_id"], ["facilities.id"], name=op.f("fk_expenses_facility_id_facilities"), ondelete="RESTRICT"
        ),
        sa.ForeignKeyConstraint(
            ["voided_by_user_id"], ["users.id"], name=op.f("fk_expenses_voided_by_user_id_users"), ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_expenses")),
    )
    op.create_index("ix_expenses_facility_spent_on", "expenses", ["facility_id", "spent_on"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_expenses_facility_spent_on", table_name="expenses")
    op.drop_table("expenses")
    op.drop_table("day_closes")

"""Pending refunds and refund settlement (independent review finding #3).

Counter (manual) refunds are now recorded as ``pending`` and settled at reception, so the sale tracks money
promised back (``refund_pending_paise``) separately from money actually returned (``refunded_paise``).

Hand-reviewed: autogenerate does not detect CHECK constraint changes, so ``ck_sales_money`` is replaced and
the new refund CHECKs are added by hand; existing refunds are backfilled.

Revision ID: 0003
Revises: 0002
Create Date: 2026-11-29 13:37:28.010639+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = '0003'
down_revision: str | None = '0002'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

REFUND_METHODS = "('cash', 'upi', 'card', 'bank_transfer', 'other', 'provider')"
SALE_STATUSES_OLD = "('open', 'paid', 'partially_paid', 'refunded', 'partially_refunded', 'void')"
SALE_STATUSES = "('open', 'paid', 'partially_paid', 'refund_pending', 'refunded', 'partially_refunded', 'void')"
BOOKING_PAY_OLD = "('unpaid', 'pending', 'paid', 'partially_paid', 'refunded', 'partially_refunded', 'waived')"
BOOKING_PAY = (
    "('unpaid', 'pending', 'paid', 'partially_paid', 'refund_pending', 'refunded', 'partially_refunded', 'waived')"
)


def upgrade() -> None:
    op.add_column('refunds', sa.Column('method', sa.String(length=16), nullable=True))
    op.add_column('refunds', sa.Column('reference', sa.String(length=100), nullable=True))
    op.add_column('refunds', sa.Column('processed_by_user_id', sa.UUID(), nullable=True))
    op.create_foreign_key(
        op.f('fk_refunds_processed_by_user_id_users'),
        'refunds',
        'users',
        ['processed_by_user_id'],
        ['id'],
        ondelete='SET NULL',
    )
    op.add_column(
        'sales', sa.Column('refund_pending_paise', sa.BigInteger(), server_default=sa.text('0'), nullable=False)
    )
    # Backfill: how existing processed refunds were paid back, and the pending total per sale.
    op.execute(
        """
        UPDATE refunds r SET method = CASE WHEN p.provider = 'manual' THEN p.method ELSE 'provider' END
        FROM payments p WHERE p.id = r.payment_id AND r.status = 'processed'
        """
    )
    op.execute("UPDATE refunds SET processed_at = created_at WHERE status = 'processed' AND processed_at IS NULL")
    op.execute(
        """
        UPDATE sales s SET refund_pending_paise = x.pending
        FROM (SELECT sale_id, sum(amount_paise) AS pending FROM refunds WHERE status = 'pending' GROUP BY sale_id) x
        WHERE x.sale_id = s.id
        """
    )
    op.drop_constraint(op.f('ck_sales_money'), 'sales', type_='check')
    op.create_check_constraint(
        op.f('ck_sales_money'),
        'sales',
        'paid_paise >= 0 AND refunded_paise >= 0 AND refund_pending_paise >= 0'
        ' AND refunded_paise + refund_pending_paise <= paid_paise',
    )
    op.create_check_constraint(
        op.f('ck_refunds_method'), 'refunds', f'method IS NULL OR method IN {REFUND_METHODS}'
    )
    op.create_check_constraint(
        op.f('ck_refunds_processed_has_time'), 'refunds', "status <> 'processed' OR processed_at IS NOT NULL"
    )
    # New status "refund_pending": money promised back but not yet handed over.
    op.drop_constraint(op.f('ck_sales_status'), 'sales', type_='check')
    op.create_check_constraint(op.f('ck_sales_status'), 'sales', f'status IN {SALE_STATUSES}')
    op.drop_constraint(op.f('ck_bookings_payment_status'), 'bookings', type_='check')
    op.create_check_constraint(op.f('ck_bookings_payment_status'), 'bookings', f'payment_status IN {BOOKING_PAY}')
    op.execute("UPDATE sales SET status = 'refund_pending' WHERE refund_pending_paise > 0")
    op.execute(
        "UPDATE bookings b SET payment_status = 'refund_pending' FROM sales s"
        " WHERE s.id = b.sale_id AND s.status = 'refund_pending'"
    )


def downgrade() -> None:
    op.execute(
        "UPDATE bookings b SET payment_status = 'refunded' FROM sales s"
        " WHERE s.id = b.sale_id AND b.payment_status = 'refund_pending'"
    )
    op.execute("UPDATE sales SET status = 'refunded' WHERE status = 'refund_pending'")
    op.drop_constraint(op.f('ck_bookings_payment_status'), 'bookings', type_='check')
    op.create_check_constraint(op.f('ck_bookings_payment_status'), 'bookings', f'payment_status IN {BOOKING_PAY_OLD}')
    op.drop_constraint(op.f('ck_sales_status'), 'sales', type_='check')
    op.create_check_constraint(op.f('ck_sales_status'), 'sales', f'status IN {SALE_STATUSES_OLD}')
    op.drop_constraint(op.f('ck_refunds_processed_has_time'), 'refunds', type_='check')
    op.drop_constraint(op.f('ck_refunds_method'), 'refunds', type_='check')
    op.drop_constraint(op.f('ck_sales_money'), 'sales', type_='check')
    op.create_check_constraint(
        op.f('ck_sales_money'), 'sales', 'paid_paise >= 0 AND refunded_paise >= 0 AND refunded_paise <= paid_paise'
    )
    op.drop_column('sales', 'refund_pending_paise')
    op.drop_constraint(op.f('fk_refunds_processed_by_user_id_users'), 'refunds', type_='foreignkey')
    op.drop_column('refunds', 'processed_by_user_id')
    op.drop_column('refunds', 'reference')
    op.drop_column('refunds', 'method')

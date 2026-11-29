"""Refresh-token generations (independent review finding #12a).

Refresh tokens become ``<session hex>.<generation>.<mac>``. Presenting any superseded generation of a session
revokes it, not just the immediately previous one. Existing sessions keep generation 0; their old-format
cookies no longer parse, so those users simply sign in again.

Revision ID: 0004
Revises: 0003
Create Date: 2026-11-29 13:58:02.114551+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = '0004'
down_revision: str | None = '0003'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'auth_sessions', sa.Column('refresh_generation', sa.Integer(), server_default=sa.text('0'), nullable=False)
    )
    op.create_check_constraint(op.f('ck_auth_sessions_refresh_generation'), 'auth_sessions', 'refresh_generation >= 0')


def downgrade() -> None:
    op.drop_constraint(op.f('ck_auth_sessions_refresh_generation'), 'auth_sessions', type_='check')
    op.drop_column('auth_sessions', 'refresh_generation')

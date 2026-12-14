"""Printed QR codes become permanent and readable (ADR-030).

Each active code switches, in place, to the code it would get today: the court slug (``court-1``) or the facility
slug for the entrance (``smash-it-up``), then ``<venue>-<court>``. It keeps its random code only when both are
taken or too long. The rows stay the same, so scan counts and the bookings that point at them are untouched.
The rule mirrors ``app.modules.qr.service.preferred_codes``; migrations don't import app code.

No schema change: ``rotated_from_id`` stays as an unused legacy column.

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-14
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0010"
down_revision: str | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CODE_MAX_LENGTH = 32  # qr_codes.code


def _preferred(facility_slug: str, court_slug: str | None) -> list[str]:
    wanted = [court_slug, f"{facility_slug}-{court_slug}"] if court_slug else [facility_slug]
    return [c for c in wanted if len(c) <= CODE_MAX_LENGTH]


def upgrade() -> None:
    conn = op.get_bind()
    taken = set(conn.execute(sa.text("SELECT code FROM qr_codes")).scalars())
    rows = conn.execute(
        sa.text(
            """
            SELECT q.id, q.code, f.slug AS facility_slug, c.slug AS court_slug
              FROM qr_codes AS q
              JOIN facilities AS f ON f.id = q.facility_id
              LEFT JOIN courts AS c ON c.id = q.court_id
             WHERE q.is_active
             ORDER BY (q.kind = 'facility') DESC, q.created_at, q.id
            """
        )
    ).all()
    for row in rows:
        if row.code in _preferred(row.facility_slug, row.court_slug):
            continue  # already permanent
        for code in _preferred(row.facility_slug, row.court_slug):
            if code not in taken:
                conn.execute(sa.text("UPDATE qr_codes SET code = :code WHERE id = :id"), {"code": code, "id": row.id})
                taken.discard(row.code)
                taken.add(code)
                break


def downgrade() -> None:
    # The random codes are not kept, and the readable codes keep working under the old rules, so there is
    # nothing to undo.
    pass

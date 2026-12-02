"""Pickleball: new courts default to it, paddles become a rental kind, and this venue's courts are relabelled.

The sport lives in the data (``courts.sport``), so switching it is a migration, not a rename across the code.
The relabelling is scoped to the ``smash-it-up`` facility and only touches courts still marked ``badminton``,
so a future badminton court added on purpose is left alone.

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-02
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0009"
down_revision: str | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_KINDS_NEW = "('paddle', 'racket', 'shoes', 'net', 'machine', 'other')"
_KINDS_OLD = "('racket', 'shoes', 'net', 'machine', 'other')"


def upgrade() -> None:
    op.execute("ALTER TABLE courts ALTER COLUMN sport SET DEFAULT 'pickleball'")
    op.drop_constraint(op.f("ck_rental_assets_kind"), "rental_assets", type_="check")
    op.create_check_constraint("kind", "rental_assets", f"kind IN {_KINDS_NEW}")
    # Smash It Up's two courts are pickleball now; strip the old sport out of their names as well.
    op.execute(
        """
        UPDATE courts AS c
           SET sport = 'pickleball',
               name = btrim(regexp_replace(c.name, '^Badminton\\s+', ''))
          FROM facilities AS f
         WHERE f.id = c.facility_id
           AND f.slug = 'smash-it-up'
           AND c.sport = 'badminton'
        """
    )


def downgrade() -> None:
    op.execute(
        """
        UPDATE courts AS c
           SET sport = 'badminton',
               name = 'Badminton ' || c.name
          FROM facilities AS f
         WHERE f.id = c.facility_id
           AND f.slug = 'smash-it-up'
           AND c.sport = 'pickleball'
        """
    )
    op.execute("UPDATE rental_assets SET kind = 'racket' WHERE kind = 'paddle'")
    op.drop_constraint(op.f("ck_rental_assets_kind"), "rental_assets", type_="check")
    op.create_check_constraint("kind", "rental_assets", f"kind IN {_KINDS_OLD}")
    op.execute("ALTER TABLE courts ALTER COLUMN sport SET DEFAULT 'badminton'")

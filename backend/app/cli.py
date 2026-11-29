"""`courtos` command-line interface (operations tasks; each command commits its own transaction).

courtos migrate                     # alembic upgrade head
courtos sync-rbac                   # upsert permissions + system roles
courtos seed [--owner-email ...]    # idempotent venue setup (password via COURTOS_OWNER_PASSWORD or prompt)
courtos create-owner --email ...    # add another owner
courtos expire-holds                # sweep expired holds + finish past bookings (Phase 2)
"""

from __future__ import annotations

import argparse
import getpass
import os
import sys
from pathlib import Path

from app.core.db import SessionLocal
from app.models import all as _all_models  # noqa: F401 — every table registered before any flush

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _password(arg: str | None) -> str:
    value = arg or os.environ.get("COURTOS_OWNER_PASSWORD")
    if value:
        return value
    if not sys.stdin.isatty():
        raise SystemExit("Provide --owner-password or COURTOS_OWNER_PASSWORD")
    return getpass.getpass("Owner password (min 10 chars): ")


def cmd_migrate(_: argparse.Namespace) -> None:
    from alembic.config import Config

    from alembic import command

    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    command.upgrade(cfg, "head")
    print("Database migrated to head.")


def cmd_sync_rbac(_: argparse.Namespace) -> None:
    from app.modules.identity.service import sync_rbac

    with SessionLocal() as db:
        sync_rbac(db)
        db.commit()
    print("RBAC synced.")


def cmd_seed(args: argparse.Namespace) -> None:
    from app.seed import seed_base

    password = _password(args.owner_password) if args.owner_email else None
    with SessionLocal() as db:
        result = seed_base(db, owner_email=args.owner_email, owner_password=password, owner_name=args.owner_name)
        db.commit()
    created = ", ".join(result.created) or "nothing (already set up)"
    print(f"Seeded facility '{result.facility.slug}'. Created: {created}")


def cmd_create_owner(args: argparse.Namespace) -> None:
    from app.seed import ensure_owner

    with SessionLocal() as db:
        user, created = ensure_owner(db, email=args.email, password=_password(args.password), full_name=args.name)
        db.commit()
    print(("Created" if created else "Exists:") + f" owner {user.email}")


def cmd_expire_holds(_: argparse.Namespace) -> None:
    from app.modules.bookings.service import sweep

    with SessionLocal() as db:
        counts = sweep(db)
        db.commit()
    print(f"Sweep complete: {counts}")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="courtos", description="Smash It Up CourtOS operations")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("migrate").set_defaults(fn=cmd_migrate)
    sub.add_parser("sync-rbac").set_defaults(fn=cmd_sync_rbac)
    seed = sub.add_parser("seed")
    seed.add_argument("--owner-email")
    seed.add_argument("--owner-name", default="Owner")
    seed.add_argument("--owner-password")
    seed.set_defaults(fn=cmd_seed)
    owner = sub.add_parser("create-owner")
    owner.add_argument("--email", required=True)
    owner.add_argument("--name", default="Owner")
    owner.add_argument("--password")
    owner.set_defaults(fn=cmd_create_owner)
    sub.add_parser("expire-holds").set_defaults(fn=cmd_expire_holds)
    args = parser.parse_args(argv)
    args.fn(args)


if __name__ == "__main__":
    main()

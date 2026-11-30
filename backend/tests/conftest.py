"""Test harness: real PostgreSQL, migrated from an empty schema once per session, truncated per test."""

import os

os.environ["APP_ENV"] = "test"
os.environ["DATABASE_URL"] = os.environ.get(
    "TEST_DATABASE_URL", "postgresql+psycopg://courtos:courtos_local_dev@127.0.0.1:5432/courtos_test"
)
os.environ.setdefault("OTP_DEV_ECHO", "true")
os.environ.setdefault("LOG_JSON", "false")
os.environ.setdefault("LOG_LEVEL", "WARNING")
os.environ.setdefault("PUBLIC_BASE_URL", "https://book.test")

from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from alembic import command
from app.core import clock
from app.core.db import SessionLocal, get_engine
from app.models import all as _all_models  # noqa: F401
from app.modules.notifications.service import get_notifier

BACKEND_DIR = Path(__file__).resolve().parents[1]
OWNER_EMAIL = "owner@smashitup.in"
OWNER_PASSWORD = "Owner-Pass-2026!"


@pytest.fixture(scope="session", autouse=True)
def migrated_database() -> Iterator[None]:
    engine = get_engine()
    with engine.begin() as conn:
        conn.execute(text("DROP SCHEMA IF EXISTS public CASCADE"))
        conn.execute(text("CREATE SCHEMA public"))
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.attributes["configure_logger"] = False
    command.upgrade(cfg, "head")
    yield


@pytest.fixture(autouse=True)
def clean_state(migrated_database: None) -> Iterator[None]:
    with get_engine().begin() as conn:
        tables = (
            conn.execute(
                text("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'alembic_version'")
            )
            .scalars()
            .all()
        )
        if tables:
            conn.execute(text("TRUNCATE " + ", ".join(f'"{t}"' for t in tables) + " RESTART IDENTITY CASCADE"))
    clock.unfreeze()
    get_notifier().outbox.clear()
    yield
    clock.unfreeze()


@pytest.fixture
def db() -> Iterator[Session]:
    session = SessionLocal()
    try:
        yield session
    finally:
        session.rollback()
        session.close()


@pytest.fixture
def client() -> Iterator[TestClient]:
    from app.main import create_app

    with TestClient(create_app()) as c:
        yield c


@pytest.fixture
def seeded_venue(db: Session):
    """The venue exactly as shipped (flat ₹400/h)."""
    from app.seed import seed_base

    result = seed_base(db, owner_email=OWNER_EMAIL, owner_password=OWNER_PASSWORD)
    db.commit()
    return result


@pytest.fixture
def seeded(seeded_venue, db: Session):
    """Shipped venue + a varied price table (Mon–Fri off-peak ₹400 until 17:00, peak ₹600 after, weekends ₹600)
    so repricing, adjustments and refunds are exercised with different rates. The owner sets these in Admin."""
    from sqlalchemy import delete

    from app.modules.facilities.models import Facility, PricingRule
    from app.seed_venue import CLOSE_MINUTE, OPEN_MINUTE, WEEKDAYS, WEEKEND

    facility = db.scalar(select(Facility).where(Facility.slug == "smash-it-up"))
    db.execute(delete(PricingRule).where(PricingRule.facility_id == facility.id))
    for name, days, start, end, rate in (
        ("Off-peak", WEEKDAYS, OPEN_MINUTE, 17 * 60, 40_000),
        ("Peak", WEEKDAYS, 17 * 60, CLOSE_MINUTE, 60_000),
        ("Weekend", WEEKEND, OPEN_MINUTE, CLOSE_MINUTE, 60_000),
    ):
        db.add(
            PricingRule(
                facility_id=facility.id,
                name=name,
                days_of_week=days,
                start_minute=start,
                end_minute=end,
                rate_per_hour_paise=rate,
            )
        )
    db.commit()
    return seeded_venue


# --- helpers -----------------------------------------------------------------------------------------
def auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


CSRF = {"X-Requested-With": "courtos"}


def staff_token(client: TestClient, email: str = OWNER_EMAIL, password: str = OWNER_PASSWORD) -> str:
    r = client.post("/api/v1/auth/staff/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return r.json()["access_token"]


def make_staff(db: Session, role: str, email: str, password: str = "Staff-Pass-2026!") -> None:
    from app.modules.identity.service import create_staff

    create_staff(db, actor=None, email=email, full_name=role.title(), password=password, role_codes=[role])
    db.commit()


def customer_token(client: TestClient, phone: str = "+919876543210", name: str = "Asha Rao") -> str:
    r = client.post("/api/v1/auth/otp/request", json={"phone": phone})
    assert r.status_code == 200, r.text
    body = r.json()
    r = client.post(
        "/api/v1/auth/otp/verify",
        json={"challenge_id": body["challenge_id"], "code": body["dev_code"], "full_name": name},
    )
    assert r.status_code == 200, r.text
    return r.json()["access_token"]

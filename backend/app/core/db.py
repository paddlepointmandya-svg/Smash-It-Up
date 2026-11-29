"""Database engine and session management.

Transaction rule (see CLAUDE.md): services ``flush``; the router/CLI/webhook entrypoint ``commit``s.
FastAPI runs the exit code of ``yield`` dependencies *after* the response is sent by default, so we never
commit in a dependency; ``get_db`` is declared with ``scope="function"`` so the connection returns to the
pool as soon as the endpoint finishes.
"""

from __future__ import annotations

from collections.abc import Iterator

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings

_engine: Engine | None = None
_session_factory: sessionmaker[Session] | None = None


def get_engine() -> Engine:
    global _engine, _session_factory
    if _engine is None:
        settings = get_settings()
        _engine = create_engine(
            settings.database_url,
            pool_size=settings.db_pool_size,
            max_overflow=settings.db_max_overflow,
            pool_pre_ping=True,
            echo=settings.db_echo,
            connect_args={"options": "-c timezone=UTC"},
        )
        _session_factory = sessionmaker(bind=_engine, expire_on_commit=False)
    return _engine


def SessionLocal() -> Session:  # noqa: N802 — conventional factory name
    get_engine()
    assert _session_factory is not None
    return _session_factory()


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        if db.in_transaction():
            db.rollback()
        db.close()


def dispose_engine() -> None:
    global _engine, _session_factory
    if _engine is not None:
        _engine.dispose()
    _engine = None
    _session_factory = None

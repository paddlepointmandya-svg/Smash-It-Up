"""Idempotency-Key support. The record is inserted in the same transaction as the work, so a failed request
leaves nothing behind (safe to retry) and a concurrent duplicate waits on the unique index, then replays."""

from __future__ import annotations

import hashlib
import json
import re
import uuid
from collections.abc import Callable
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core import clock
from app.core.errors import Conflict, RuleViolation
from app.modules.bookings.models import IdempotencyRecord

_KEY_RE = re.compile(r"^[A-Za-z0-9_.:-]{8,128}$")


def run_idempotent(
    db: Session,
    *,
    scope: str,
    key: str | None,
    payload: dict[str, Any],
    handler: Callable[[], tuple[int, dict[str, Any]]],
) -> tuple[int, dict[str, Any]]:
    if key is None:
        status, body = handler()
        db.commit()
        return status, body
    if not _KEY_RE.match(key):
        raise RuleViolation("Idempotency-Key must be 8–128 URL-safe characters.", code="validation_error")
    request_hash = hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()
    record_id = db.scalar(
        insert(IdempotencyRecord)
        .values(id=uuid.uuid4(), scope=scope, key=key, request_hash=request_hash, created_at=clock.now())
        .on_conflict_do_nothing(constraint="uq_idempotency_records_scope_key")
        .returning(IdempotencyRecord.id)
    )
    if record_id is None:
        existing = db.scalar(
            select(IdempotencyRecord).where(IdempotencyRecord.scope == scope, IdempotencyRecord.key == key)
        )
        assert existing is not None
        if existing.request_hash != request_hash:
            raise Conflict("This Idempotency-Key was used with a different request.", code="idempotency_conflict")
        if existing.response_status is None or existing.response_body is None:
            raise Conflict("The original request is still being processed.", code="request_in_progress")
        db.rollback()
        return existing.response_status, existing.response_body
    status, body = handler()
    db.execute(
        update(IdempotencyRecord)
        .where(IdempotencyRecord.id == record_id)
        .values(response_status=status, response_body=body)
    )
    db.commit()
    return status, body

"""Write audit entries inside the caller's transaction (so audit and change commit atomically)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Any, Literal

from sqlalchemy.orm import Session

from app.core import clock
from app.core.context import current
from app.modules.audit.models import AuditLog

ActorType = Literal["user", "customer", "system", "provider"]


@dataclass(frozen=True)
class Actor:
    type: ActorType
    id: uuid.UUID | None = None


SYSTEM_ACTOR = Actor("system")
PROVIDER_ACTOR = Actor("provider")


def record(
    db: Session,
    *,
    action: str,
    entity_type: str,
    entity_id: Any = None,
    actor: Actor | None = None,
    facility_id: uuid.UUID | None = None,
    details: dict[str, Any] | None = None,
) -> AuditLog:
    ctx = current()
    actor = actor or SYSTEM_ACTOR
    entry = AuditLog(
        occurred_at=clock.now(),
        actor_type=actor.type,
        actor_id=actor.id,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
        facility_id=facility_id,
        request_id=ctx.request_id if ctx else None,
        ip=ctx.ip if ctx else None,
        user_agent=ctx.user_agent if ctx else None,
        details=details or {},
    )
    db.add(entry)
    return entry

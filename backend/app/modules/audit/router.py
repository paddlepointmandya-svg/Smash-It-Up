import uuid
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import func, select

from app.modules.audit.models import AuditLog
from app.modules.identity.deps import CurrentFacility, DbSession, Perm
from app.modules.identity.service import has_global_permission

router = APIRouter(prefix="/admin", tags=["admin · audit"])


class AuditOut(BaseModel):
    id: int
    occurred_at: datetime
    actor_type: str
    actor_id: uuid.UUID | None
    action: str
    entity_type: str
    entity_id: str | None
    request_id: str | None
    ip: str | None
    details: dict[str, Any]


class AuditPage(BaseModel):
    items: list[AuditOut]
    total: int


@router.get("/audit-logs", response_model=AuditPage)
def list_audit_logs(
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("audit.view"),
    entity_type: str | None = None,
    entity_id: str | None = None,
    action: str | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> AuditPage:
    stmt = select(AuditLog)
    if not has_global_permission(db, principal.id, "audit.view"):
        stmt = stmt.where(AuditLog.facility_id == facility.id)  # venue staff: their venue's records only
    if entity_type:
        stmt = stmt.where(AuditLog.entity_type == entity_type)
    if entity_id:
        stmt = stmt.where(AuditLog.entity_id == entity_id)
    if action:
        stmt = stmt.where(AuditLog.action == action)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(AuditLog.id.desc()).limit(limit).offset(offset)).all()
    return AuditPage(items=[AuditOut.model_validate(r, from_attributes=True) for r in rows], total=total)

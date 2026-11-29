"""QR management for printed court/facility codes."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Response

from app.modules.bookings.schemas import QrCodeOut
from app.modules.identity.deps import CurrentFacility, DbSession, Perm
from app.modules.qr import service
from app.modules.qr.models import QrCode

router = APIRouter(prefix="/admin", tags=["admin · qr"])


def _out(q: QrCode) -> QrCodeOut:
    return QrCodeOut(
        id=q.id,
        kind=q.kind,
        court_id=q.court_id,
        label=q.label,
        code=q.code,
        url=service.target_url(q.code),
        is_active=q.is_active,
        scan_count=q.scan_count,
        last_scanned_at=q.last_scanned_at,
        created_at=q.created_at,
    )


@router.get("/qr-codes", response_model=list[QrCodeOut])
def list_codes(db: DbSession, facility: CurrentFacility, _: Perm("qr.manage")) -> list[QrCodeOut]:
    return [_out(q) for q in service.list_codes(db, facility.id)]


@router.post("/qr-codes/ensure", response_model=list[QrCodeOut])
def ensure_codes(db: DbSession, facility: CurrentFacility, _: Perm("qr.manage")) -> list[QrCodeOut]:
    service.ensure_default_codes(db, facility)
    db.commit()
    return [_out(q) for q in service.list_codes(db, facility.id)]


@router.post("/qr-codes/{qr_id}/rotate", response_model=QrCodeOut)
def rotate(qr_id: uuid.UUID, db: DbSession, facility: CurrentFacility, principal: Perm("qr.manage")) -> QrCodeOut:
    qr = service.rotate(db, facility, qr_id, principal.actor)
    db.commit()
    return _out(qr)


@router.get("/qr-codes/{qr_id}/image")
def image(
    qr_id: uuid.UUID,
    db: DbSession,
    facility: CurrentFacility,
    _: Perm("qr.manage"),
    format: Literal["svg", "png"] = "svg",
    scale: Annotated[int, Query(ge=1, le=40)] = 12,
) -> Response:
    qr = service.get_code(db, facility.id, qr_id)
    media = "image/svg+xml" if format == "svg" else "image/png"
    filename = f"smash-it-up-{qr.kind}-{qr.code}.{format}"
    return Response(
        service.render(service.target_url(qr.code), format, scale),
        media_type=media,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )

"""FastAPI dependencies: DB session, facility context, principal resolution and permission checks."""

from collections.abc import Callable
from typing import Annotated

from fastapi import Depends, Header
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.errors import Forbidden, Unauthorized
from app.modules.facilities import service as facilities
from app.modules.facilities.models import Facility
from app.modules.identity import service as identity
from app.modules.identity.service import Principal

# scope="function": release the connection before the response is sent (FastAPI ≥ 0.121).
DbSession = Annotated[Session, Depends(get_db, scope="function")]

_bearer = HTTPBearer(auto_error=False, scheme_name="AccessToken")


def current_facility(
    db: DbSession, x_facility: Annotated[str | None, Header(alias="X-Facility")] = None
) -> Facility:
    return facilities.resolve_facility(db, x_facility)


CurrentFacility = Annotated[Facility, Depends(current_facility)]


def get_principal(
    db: DbSession,
    facility: CurrentFacility,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> Principal:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise Unauthorized()
    return identity.resolve_access_token(db, credentials.credentials, facility_id=facility.id)


def require_staff(principal: Annotated[Principal, Depends(get_principal)]) -> Principal:
    if principal.type != "user":
        raise Forbidden("Staff access only.", code="staff_only")
    return principal


def require_customer(principal: Annotated[Principal, Depends(get_principal)]) -> Principal:
    if principal.type != "customer":
        raise Forbidden("Customer access only.", code="customer_only")
    return principal


def require_permissions(*permissions: str) -> Callable[[Principal], Principal]:
    def _check(principal: Annotated[Principal, Depends(require_staff)]) -> Principal:
        missing = [p for p in permissions if not principal.can(p)]
        if missing:
            raise Forbidden(details={"missing_permissions": missing})
        return principal

    _check.__name__ = f"require_{'_'.join(p.replace('.', '_') for p in permissions)}"
    return _check


StaffPrincipal = Annotated[Principal, Depends(require_staff)]
CustomerPrincipal = Annotated[Principal, Depends(require_customer)]


def Perm(*permissions: str):  # noqa: N802 — reads like a type annotation at call sites
    """``principal: Perm("bookings.view")`` → Annotated dependency enforcing the permissions."""
    return Annotated[Principal, Depends(require_permissions(*permissions))]

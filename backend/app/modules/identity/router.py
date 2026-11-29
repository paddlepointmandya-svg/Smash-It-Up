"""Auth endpoints (customer OTP, staff login, refresh, logout, me) and staff administration.

No ``from __future__ import annotations`` in routers: FastAPI resolves dependency annotations at import.
"""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Cookie, Depends, Header, Query, Response
from sqlalchemy import select

from app.core.config import get_settings
from app.core.errors import Forbidden
from app.modules.customers.service import mask_phone
from app.modules.identity import service
from app.modules.identity.deps import CurrentFacility, DbSession, Perm, get_principal
from app.modules.identity.models import Permission, Role, RolePermission, User
from app.modules.identity.schemas import (
    OtpRequestIn,
    OtpRequestOut,
    OtpVerifyIn,
    PrincipalOut,
    RoleOut,
    StaffCreateIn,
    StaffLoginIn,
    StaffOut,
    StaffUpdateIn,
    TokenOut,
)
from app.modules.identity.service import IssuedTokens, Principal

router = APIRouter(prefix="/auth", tags=["auth"])
staff_router = APIRouter(prefix="/admin", tags=["admin · staff"])

COOKIE_PATH = "/api/v1/auth"
REFRESH_COOKIES = {"user": "siu_rt_staff", "customer": "siu_rt_customer"}
Audience = Literal["staff", "customer"]


def _principal_type(audience: Audience) -> Literal["user", "customer"]:
    return "user" if audience == "staff" else "customer"


def _set_refresh_cookie(response: Response, principal_type: str, tokens: IssuedTokens) -> None:
    response.set_cookie(
        REFRESH_COOKIES[principal_type],
        tokens.refresh_token,
        max_age=tokens.refresh_max_age,
        path=COOKIE_PATH,
        secure=get_settings().cookie_secure,
        httponly=True,
        samesite="strict",
    )


def _require_csrf_header(x_requested_with: Annotated[str | None, Header()] = None) -> None:
    # Cookie-authenticated endpoints need a custom header that cross-site forms cannot send.
    if x_requested_with != "courtos":
        raise Forbidden("Missing X-Requested-With header.", code="csrf_failed")


def _principal_out(p: Principal) -> PrincipalOut:
    return PrincipalOut(
        type=p.type,
        id=p.id,
        name=p.name,
        email=p.email,
        phone_masked=mask_phone(p.phone),
        roles=list(p.roles),
        permissions=sorted(p.permissions),
    )


@router.post("/otp/request", response_model=OtpRequestOut)
def otp_request(body: OtpRequestIn, db: DbSession) -> OtpRequestOut:
    s = get_settings()
    challenge, code = service.request_otp(db, body.phone)
    db.commit()
    service.deliver_otp(challenge.phone_e164, code)  # after commit: never send a code we did not persist
    return OtpRequestOut(
        challenge_id=challenge.id,
        phone_masked=mask_phone(challenge.phone_e164) or "",
        expires_in=s.otp_ttl_seconds,
        resend_after=s.otp_resend_cooldown_seconds,
        dev_code=code if s.otp_echo_enabled else None,
    )


@router.post("/otp/verify", response_model=TokenOut)
def otp_verify(body: OtpVerifyIn, response: Response, db: DbSession) -> TokenOut:
    customer, tokens, _created = service.verify_otp(db, body.challenge_id, body.code, full_name=body.full_name)
    db.commit()
    _set_refresh_cookie(response, "customer", tokens)
    principal = Principal(
        type="customer",
        id=customer.id,
        session_id=tokens.session_id,
        name=customer.full_name,
        phone=customer.phone_e164,
    )
    return TokenOut(access_token=tokens.access_token, expires_in=tokens.expires_in, principal=_principal_out(principal))


@router.post("/staff/login", response_model=TokenOut)
def staff_login(body: StaffLoginIn, response: Response, db: DbSession, facility: CurrentFacility) -> TokenOut:
    _user, tokens = service.login_staff(db, body.email, body.password)
    db.commit()
    _set_refresh_cookie(response, "user", tokens)
    principal = service.resolve_access_token(db, tokens.access_token, facility_id=facility.id)
    return TokenOut(access_token=tokens.access_token, expires_in=tokens.expires_in, principal=_principal_out(principal))


@router.post("/refresh", response_model=TokenOut, dependencies=[Depends(_require_csrf_header)])
def refresh(
    response: Response,
    db: DbSession,
    facility: CurrentFacility,
    audience: Annotated[Audience, Query()],
    siu_rt_staff: Annotated[str | None, Cookie()] = None,
    siu_rt_customer: Annotated[str | None, Cookie()] = None,
) -> TokenOut:
    principal_type = _principal_type(audience)
    token = siu_rt_staff if principal_type == "user" else siu_rt_customer
    tokens = service.refresh_session(db, token, principal_type=principal_type)
    db.commit()
    _set_refresh_cookie(response, principal_type, tokens)
    principal = service.resolve_access_token(db, tokens.access_token, facility_id=facility.id)
    return TokenOut(access_token=tokens.access_token, expires_in=tokens.expires_in, principal=_principal_out(principal))


@router.post("/logout", status_code=204, dependencies=[Depends(_require_csrf_header)])
def logout(
    response: Response,
    db: DbSession,
    audience: Annotated[Audience, Query()],
    siu_rt_staff: Annotated[str | None, Cookie()] = None,
    siu_rt_customer: Annotated[str | None, Cookie()] = None,
) -> Response:
    principal_type = _principal_type(audience)
    service.revoke_by_refresh_token(db, siu_rt_staff if principal_type == "user" else siu_rt_customer)
    db.commit()
    response.delete_cookie(REFRESH_COOKIES[principal_type], path=COOKIE_PATH)
    response.status_code = 204
    return response


@router.get("/me", response_model=PrincipalOut)
def me(principal: Annotated[Principal, Depends(get_principal)]) -> PrincipalOut:
    return _principal_out(principal)


# --- Staff administration ---------------------------------------------------------------------------
def _staff_out(db: DbSession, user: User) -> StaffOut:
    return StaffOut(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        phone_e164=user.phone_e164,
        is_active=user.is_active,
        roles=service.user_role_codes(db, user.id),
        last_login_at=user.last_login_at,
        created_at=user.created_at,
    )


@staff_router.get("/staff", response_model=list[StaffOut])
def list_staff(db: DbSession, _: Perm("staff.manage")) -> list[StaffOut]:
    return [_staff_out(db, u) for u in db.scalars(select(User).order_by(User.full_name))]


@staff_router.post("/staff", response_model=StaffOut, status_code=201)
def create_staff(
    body: StaffCreateIn, db: DbSession, facility: CurrentFacility, principal: Perm("staff.manage")
) -> StaffOut:
    user = service.create_staff(
        db,
        actor=principal,
        facility_id=facility.id,
        email=body.email,
        full_name=body.full_name,
        password=body.password,
        role_codes=body.roles,
        phone=body.phone,
    )
    db.commit()
    return _staff_out(db, user)


@staff_router.patch("/staff/{user_id}", response_model=StaffOut)
def update_staff(
    user_id: uuid.UUID,
    body: StaffUpdateIn,
    db: DbSession,
    facility: CurrentFacility,
    principal: Perm("staff.manage"),
) -> StaffOut:
    user = service.update_staff(
        db,
        actor=principal,
        facility_id=facility.id,
        user_id=user_id,
        full_name=body.full_name,
        phone=body.phone,
        is_active=body.is_active,
        role_codes=body.roles,
        password=body.password,
    )
    db.commit()
    return _staff_out(db, user)


@staff_router.get("/roles", response_model=list[RoleOut])
def list_roles(db: DbSession, _: Perm("staff.manage")) -> list[RoleOut]:
    out = []
    for role in db.scalars(select(Role).order_by(Role.code)):
        perms = db.scalars(
            select(Permission.code)
            .join(RolePermission, RolePermission.permission_id == Permission.id)
            .where(RolePermission.role_id == role.id)
            .order_by(Permission.code)
        ).all()
        out.append(RoleOut(code=role.code, name=role.name, description=role.description, permissions=list(perms)))
    return out

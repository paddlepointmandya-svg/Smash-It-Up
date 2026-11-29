"""Identity use cases: staff login, customer OTP, sessions (rotating refresh tokens), RBAC, staff admin.

Transaction rule: functions here ``flush``; the caller commits. Exceptions: failure paths that must persist
state even though they raise (failed-login counters, OTP attempts, refresh-token reuse revocation) commit
before raising — otherwise the rollback would erase the very evidence that protects the account.
"""

from __future__ import annotations

import hmac
import re
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal

from sqlalchemy import delete, exists, func, or_, select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.config import get_settings
from app.core.context import current
from app.core.errors import AppError, Conflict, Forbidden, NotFound, RateLimited, RuleViolation, Unauthorized
from app.core.security import (
    burn_password_check,
    create_access_token,
    decode_access_token,
    hash_password,
    hash_token,
    otp_code_hash,
    password_needs_rehash,
    refresh_token_mac,
    verify_password,
)
from app.modules.audit.service import SYSTEM_ACTOR, Actor
from app.modules.audit.service import record as audit
from app.modules.customers import service as customers
from app.modules.customers.models import Customer
from app.modules.identity.models import AuthSession, OtpChallenge, Permission, Role, RolePermission, User, UserRole
from app.modules.identity.permissions import PERMISSIONS, PRIVILEGED_ROLES, ROLE_DEFINITIONS
from app.modules.notifications.service import get_notifier

PrincipalType = Literal["user", "customer"]
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
# pg_advisory_xact_lock key serialising "remove or deactivate an owner" (two concurrent demotions must not
# both pass the "another active owner exists" check).
_OWNER_CHANGE_LOCK = 0x5349_554F


@dataclass(frozen=True)
class Principal:
    type: PrincipalType
    id: uuid.UUID
    session_id: uuid.UUID
    name: str | None = None
    email: str | None = None
    phone: str | None = None
    roles: tuple[str, ...] = ()
    permissions: frozenset[str] = frozenset()

    @property
    def actor(self) -> Actor:
        return Actor(self.type, self.id)

    def can(self, permission: str) -> bool:
        return permission in self.permissions


@dataclass(frozen=True)
class IssuedTokens:
    access_token: str
    expires_in: int
    refresh_token: str
    refresh_max_age: int
    session_id: uuid.UUID


# --- RBAC ------------------------------------------------------------------------------------------
def sync_rbac(db: Session) -> None:
    """Upsert the permission registry and system roles; system role grants match the code exactly."""
    perms = {p.code: p for p in db.scalars(select(Permission))}
    for code, description in PERMISSIONS.items():
        if code in perms:
            perms[code].description = description
        else:
            perms[code] = Permission(id=uuid.uuid4(), code=code, description=description)
            db.add(perms[code])
    db.flush()
    roles = {r.code: r for r in db.scalars(select(Role))}
    for code, (name, description, granted) in ROLE_DEFINITIONS.items():
        role = roles.get(code)
        if role is None:
            role = Role(id=uuid.uuid4(), code=code, name=name, description=description, is_system=True)
            db.add(role)
            db.flush()
        else:
            role.name, role.description = name, description
        wanted = {perms[p].id for p in granted}
        current_ids = set(db.scalars(select(RolePermission.permission_id).where(RolePermission.role_id == role.id)))
        for pid in wanted - current_ids:
            db.add(RolePermission(role_id=role.id, permission_id=pid))
        stale = current_ids - wanted
        if stale:
            db.execute(
                delete(RolePermission).where(RolePermission.role_id == role.id, RolePermission.permission_id.in_(stale))
            )
    db.flush()


def get_user_access(db: Session, user_id: uuid.UUID, facility_id: uuid.UUID | None) -> tuple[list[str], set[str]]:
    rows = db.execute(
        select(Role.code, Permission.code)
        .select_from(UserRole)
        .join(Role, Role.id == UserRole.role_id)
        .outerjoin(RolePermission, RolePermission.role_id == Role.id)
        .outerjoin(Permission, Permission.id == RolePermission.permission_id)
        .where(
            UserRole.user_id == user_id,
            or_(UserRole.facility_id.is_(None), UserRole.facility_id == facility_id),
        )
    ).all()
    return sorted({role for role, _ in rows}), {perm for _, perm in rows if perm}


# --- Sessions ----------------------------------------------------------------------------------------
def _ttls(principal_type: PrincipalType) -> tuple[int, int]:
    s = get_settings()
    if principal_type == "user":
        return s.staff_session_ttl_seconds, s.staff_session_absolute_seconds
    return s.customer_session_ttl_seconds, s.customer_session_absolute_seconds


def _create_session(
    db: Session,
    *,
    principal_type: PrincipalType,
    user_id: uuid.UUID | None = None,
    customer_id: uuid.UUID | None = None,
) -> tuple[AuthSession, str]:
    ctx = current()
    now = clock.now()
    ttl, absolute = _ttls(principal_type)
    session_id = uuid.uuid4()
    token = _mint_refresh_token(session_id, 0)
    session = AuthSession(
        id=session_id,
        principal_type=principal_type,
        user_id=user_id,
        customer_id=customer_id,
        refresh_token_hash=hash_token(token),
        refresh_generation=0,
        created_at=now,
        last_used_at=now,
        expires_at=now + timedelta(seconds=ttl),
        absolute_expires_at=now + timedelta(seconds=absolute),
        ip=ctx.ip if ctx else None,
        user_agent=ctx.user_agent if ctx else None,
    )
    db.add(session)
    db.flush()
    return session, token


def _mint_refresh_token(session_id: uuid.UUID, generation: int) -> str:
    return f"{session_id.hex}.{generation}.{refresh_token_mac(session_id, generation)}"


def _parse_refresh_token(token: str | None) -> tuple[uuid.UUID, int] | None:
    """(session id, generation) for a token this server minted; None for anything else.

    Forged tokens are rejected without side effects, so knowing a session id never lets anyone revoke it.
    """
    parts = (token or "").split(".")
    if len(parts) != 3 or len(parts[0]) != 32 or not parts[1].isdigit() or len(parts[1]) > 9:
        return None
    try:
        session_id = uuid.UUID(hex=parts[0])
    except ValueError:
        return None
    generation = int(parts[1])
    if not hmac.compare_digest(parts[2], refresh_token_mac(session_id, generation)):
        return None
    return session_id, generation


def _issue(session: AuthSession, principal_id: uuid.UUID, refresh_token: str) -> IssuedTokens:
    access, expires_in = create_access_token(
        subject=str(principal_id), principal_type=session.principal_type, session_id=str(session.id)
    )
    horizon = min(session.expires_at, session.absolute_expires_at)
    max_age = max(0, int((horizon - clock.now()).total_seconds()))
    return IssuedTokens(access, expires_in, refresh_token, max_age, session.id)


def resolve_access_token(db: Session, token: str, *, facility_id: uuid.UUID | None) -> Principal:
    claims = decode_access_token(token)
    try:
        session_id = uuid.UUID(str(claims["sid"]))
        subject = uuid.UUID(str(claims["sub"]))
    except ValueError as exc:
        raise Unauthorized(code="token_invalid") from exc
    principal_type = claims["typ"]
    session = db.get(AuthSession, session_id)
    now = clock.now()
    if (
        session is None
        or session.revoked_at is not None
        or session.absolute_expires_at <= now
        or session.principal_type != principal_type
    ):
        raise Unauthorized("Your session has ended. Please sign in again.", code="session_invalid")
    if principal_type == "user":
        user = db.get(User, subject)
        if user is None or not user.is_active or session.user_id != user.id:
            raise Unauthorized(code="session_invalid")
        roles, perms = get_user_access(db, user.id, facility_id)
        return Principal(
            type="user",
            id=user.id,
            session_id=session_id,
            name=user.full_name,
            email=user.email,
            phone=user.phone_e164,
            roles=tuple(roles),
            permissions=frozenset(perms),
        )
    customer = db.get(Customer, subject)
    if customer is None or customer.is_blocked or session.customer_id != customer.id:
        raise Unauthorized(code="session_invalid")
    return Principal(
        type="customer", id=customer.id, session_id=session_id, name=customer.full_name, phone=customer.phone_e164
    )


def refresh_session(db: Session, refresh_token: str | None, *, principal_type: PrincipalType) -> IssuedTokens:
    parsed = _parse_refresh_token(refresh_token)
    if parsed is None:
        raise Unauthorized(code="session_invalid")
    session_id, generation = parsed
    s = get_settings()
    now = clock.now()
    session = db.scalar(
        select(AuthSession)
        .where(AuthSession.id == session_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if session is None or session.revoked_at is not None or generation > session.refresh_generation:
        raise Unauthorized(code="session_invalid")
    if generation < session.refresh_generation:
        last = session.last_used_at or session.created_at
        if (
            generation == session.refresh_generation - 1
            and (now - last).total_seconds() <= s.refresh_reuse_grace_seconds
        ):
            # Two tabs refreshed at once; the browser already holds the new cookie — client retries.
            raise Unauthorized("Session was just refreshed; retry.", code="refresh_race")
        # A genuine but superseded token came back: it was copied. Revoke the whole session (every generation).
        session.revoked_at = now
        session.revoke_reason = "refresh_token_reuse"
        audit(
            db,
            action="auth.refresh_reuse_detected",
            entity_type="auth_session",
            entity_id=session.id,
            actor=SYSTEM_ACTOR,
            details={"presented_generation": generation, "current_generation": session.refresh_generation},
        )
        db.commit()  # must survive the raise (see module docstring)
        raise Unauthorized(code="session_invalid")

    if session.principal_type != principal_type or session.expires_at <= now or session.absolute_expires_at <= now:
        raise Unauthorized(code="session_invalid")
    principal_id = session.user_id if principal_type == "user" else session.customer_id
    assert principal_id is not None
    if principal_type == "user":
        user = db.get(User, principal_id)
        active = user is not None and user.is_active
    else:
        customer = db.get(Customer, principal_id)
        active = customer is not None and not customer.is_blocked
    if not active:
        session.revoked_at = now
        session.revoke_reason = "principal_inactive"
        db.commit()
        raise Unauthorized(code="session_invalid")

    ttl, _ = _ttls(principal_type)
    session.refresh_generation += 1
    new_token = _mint_refresh_token(session.id, session.refresh_generation)
    session.previous_token_hash = session.refresh_token_hash
    session.refresh_token_hash = hash_token(new_token)
    session.last_used_at = now
    session.expires_at = min(now + timedelta(seconds=ttl), session.absolute_expires_at)
    db.flush()
    return _issue(session, principal_id, new_token)


def revoke_by_refresh_token(db: Session, refresh_token: str | None, *, reason: str = "logout") -> None:
    parsed = _parse_refresh_token(refresh_token)
    if parsed is None:
        return
    session = db.get(AuthSession, parsed[0])
    if session is not None and session.revoked_at is None:
        session.revoked_at = clock.now()
        session.revoke_reason = reason
        db.flush()


def _revoke_user_sessions(db: Session, user_id: uuid.UUID, *, reason: str, keep: uuid.UUID | None = None) -> None:
    now = clock.now()
    for session in db.scalars(
        select(AuthSession).where(AuthSession.user_id == user_id, AuthSession.revoked_at.is_(None))
    ):
        if session.id != keep:
            session.revoked_at, session.revoke_reason = now, reason


# --- Staff login -------------------------------------------------------------------------------------
def login_staff(db: Session, email: str, password: str) -> tuple[User, IssuedTokens]:
    s = get_settings()
    now = clock.now()
    user = db.scalar(select(User).where(User.email == email.strip().lower()).with_for_update())
    if user is None or not user.is_active:
        burn_password_check(password)
        raise Unauthorized("Incorrect email or password.", code="invalid_credentials")
    if user.locked_until is not None and user.locked_until > now:
        # Same work and the same answer as a wrong password: lock state must not reveal that an account exists
        # (or confirm a guessed password). The lockout itself still holds.
        burn_password_check(password)
        raise Unauthorized("Incorrect email or password.", code="invalid_credentials")
    if not verify_password(user.password_hash, password):
        user.failed_login_count += 1
        if user.failed_login_count >= s.login_max_failures:
            user.locked_until = now + timedelta(seconds=s.login_lockout_seconds)
            user.failed_login_count = 0
            audit(db, action="auth.staff_locked", entity_type="user", entity_id=user.id, actor=SYSTEM_ACTOR)
        db.commit()
        raise Unauthorized("Incorrect email or password.", code="invalid_credentials")
    user.failed_login_count = 0
    user.locked_until = None
    user.last_login_at = now
    if password_needs_rehash(user.password_hash):
        user.password_hash = hash_password(password)
    session, token = _create_session(db, principal_type="user", user_id=user.id)
    audit(db, action="auth.staff_login", entity_type="user", entity_id=user.id, actor=Actor("user", user.id))
    return user, _issue(session, user.id, token)


# --- Customer OTP ------------------------------------------------------------------------------------
def _retry_after(oldest: datetime | None, window_seconds: int, now: datetime) -> int:
    if oldest is None:
        return window_seconds
    return max(1, int(window_seconds - (now - oldest).total_seconds()))


def request_otp(db: Session, phone_raw: str) -> tuple[OtpChallenge, str]:
    """Create a challenge. Caller commits, *then* delivers the code with ``deliver_otp``."""
    s = get_settings()
    now = clock.now()
    phone = customers.normalize_phone(phone_raw)
    ctx = current()
    ip = ctx.ip if ctx else None
    # Serialise requests per phone so concurrent requests cannot bypass the limits.
    db.execute(select(func.pg_advisory_xact_lock(func.hashtext(phone))))

    def count_and_oldest(*conds: object, since: datetime) -> tuple[int, datetime | None]:
        row = db.execute(
            select(func.count(), func.min(OtpChallenge.created_at)).where(*conds, OtpChallenge.created_at > since)
        ).one()
        return int(row[0]), row[1]

    last = db.scalar(select(func.max(OtpChallenge.created_at)).where(OtpChallenge.phone_e164 == phone))
    if last is not None and (now - last).total_seconds() < s.otp_resend_cooldown_seconds:
        wait = max(1, int(s.otp_resend_cooldown_seconds - (now - last).total_seconds()))
        raise RateLimited("Please wait before requesting another code.", code="otp_rate_limited", retry_after=wait)
    n, oldest = count_and_oldest(
        OtpChallenge.phone_e164 == phone, since=now - timedelta(seconds=s.otp_phone_window_seconds)
    )
    if n >= s.otp_max_per_phone_window:
        raise RateLimited(
            "Too many codes requested. Try again later.",
            code="otp_rate_limited",
            retry_after=_retry_after(oldest, s.otp_phone_window_seconds, now),
        )
    n, oldest = count_and_oldest(OtpChallenge.phone_e164 == phone, since=now - timedelta(days=1))
    if n >= s.otp_max_per_phone_day:
        raise RateLimited(
            "Daily code limit reached.", code="otp_rate_limited", retry_after=_retry_after(oldest, 86400, now)
        )
    if ip:
        n, oldest = count_and_oldest(OtpChallenge.ip == ip, since=now - timedelta(hours=1))
        if n >= s.otp_max_per_ip_hour:
            raise RateLimited(
                "Too many codes requested from this network.",
                code="otp_rate_limited",
                retry_after=_retry_after(oldest, 3600, now),
            )

    code = f"{secrets.randbelow(10**6):06d}"
    challenge = OtpChallenge(id=uuid.uuid4(), phone_e164=phone, ip=ip, created_at=now)
    challenge.code_hash = otp_code_hash(challenge.id, code)
    challenge.expires_at = now + timedelta(seconds=s.otp_ttl_seconds)
    challenge.max_attempts = s.otp_max_attempts
    db.add(challenge)
    db.flush()
    return challenge, code


def deliver_otp(phone_e164: str, code: str) -> None:
    get_notifier().send_otp(phone_e164, code)


def verify_otp(
    db: Session, challenge_id: uuid.UUID, code: str, *, full_name: str | None = None
) -> tuple[Customer, IssuedTokens, bool]:
    now = clock.now()
    challenge = db.scalar(select(OtpChallenge).where(OtpChallenge.id == challenge_id).with_for_update())
    if challenge is None:
        raise AppError("That code is invalid. Request a new one.", code="otp_invalid")
    if challenge.consumed_at is not None or challenge.expires_at <= now:
        raise AppError("That code has expired. Request a new one.", code="otp_expired")
    if challenge.attempts >= challenge.max_attempts:
        raise RateLimited("Too many wrong attempts. Request a new code.", code="otp_locked", retry_after=60)
    if not hmac.compare_digest(challenge.code_hash, otp_code_hash(challenge.id, code.strip())):
        challenge.attempts += 1
        remaining = challenge.max_attempts - challenge.attempts
        db.commit()
        if remaining <= 0:
            raise RateLimited("Too many wrong attempts. Request a new code.", code="otp_locked", retry_after=60)
        raise AppError("That code is incorrect.", code="otp_invalid", details={"attempts_remaining": remaining})
    challenge.consumed_at = now
    customer, created = customers.get_or_create_by_phone(db, challenge.phone_e164, full_name=full_name)
    if customer.is_blocked:
        db.commit()
        raise Forbidden("This account cannot book online. Please contact reception.", code="customer_blocked")
    customer.last_seen_at = now
    session, token = _create_session(db, principal_type="customer", customer_id=customer.id)
    audit(
        db,
        action="auth.customer_login",
        entity_type="customer",
        entity_id=customer.id,
        actor=Actor("customer", customer.id),
        details={"new_customer": created},
    )
    return customer, _issue(session, customer.id, token), created


# --- Staff administration ---------------------------------------------------------------------------
def _validate_password(password: str, email: str) -> None:
    if len(password) < 10:
        raise RuleViolation("Password must be at least 10 characters.", code="weak_password")
    if password.lower() == email.lower() or password.isdigit():
        raise RuleViolation("Choose a less guessable password.", code="weak_password")


def _roles_by_code(db: Session, codes: list[str]) -> list[Role]:
    roles = list(db.scalars(select(Role).where(Role.code.in_(codes))))
    missing = set(codes) - {r.code for r in roles}
    if missing:
        raise RuleViolation("Unknown role.", code="unknown_role", details={"roles": sorted(missing)})
    return roles


def has_global_permission(db: Session, user_id: uuid.UUID, code: str) -> bool:
    return bool(
        db.scalar(
            select(
                exists().where(
                    UserRole.user_id == user_id,
                    UserRole.facility_id.is_(None),
                    RolePermission.role_id == UserRole.role_id,
                    Permission.id == RolePermission.permission_id,
                    Permission.code == code,
                )
            )
        )
    )


def _grant_scope(db: Session, actor: Principal | None, facility_id: uuid.UUID | None) -> uuid.UUID | None:
    """Where new role grants apply: everywhere for global staff admins, else only the actor's venue."""
    if actor is None or has_global_permission(db, actor.id, "staff.manage"):
        return None
    if facility_id is None:
        raise Forbidden("Staff changes need a venue context.", code="facility_required")
    return facility_id


def _guard_privileged(actor: Principal, role_codes: set[str]) -> None:
    if role_codes & PRIVILEGED_ROLES and "owner" not in actor.roles:
        raise Forbidden("Only an owner can grant owner or manager roles.", code="privileged_role")


def user_role_codes(db: Session, user_id: uuid.UUID) -> list[str]:
    return sorted(
        db.scalars(select(Role.code).join(UserRole, UserRole.role_id == Role.id).where(UserRole.user_id == user_id))
    )


def create_staff(
    db: Session,
    *,
    actor: Principal | None,
    email: str,
    full_name: str,
    password: str,
    role_codes: list[str],
    phone: str | None = None,
    facility_id: uuid.UUID | None = None,
) -> User:
    email_n = email.strip().lower()
    if not _EMAIL_RE.match(email_n):
        raise RuleViolation("Enter a valid email address.", code="invalid_email")
    _validate_password(password, email_n)
    roles = _roles_by_code(db, role_codes)
    if actor is not None:
        _guard_privileged(actor, set(role_codes))
    scope = _grant_scope(db, actor, facility_id)
    if db.scalar(select(User.id).where(User.email == email_n)):
        raise Conflict("A staff account with this email already exists.", code="email_taken")
    phone_e164 = customers.normalize_phone(phone) if phone else None
    user = User(
        id=uuid.uuid4(),
        email=email_n,
        full_name=full_name.strip(),
        phone_e164=phone_e164,
        password_hash=hash_password(password),
        password_changed_at=clock.now(),
    )
    db.add(user)
    db.flush()
    for role in roles:
        db.add(UserRole(user_id=user.id, role_id=role.id, facility_id=scope))
    audit(
        db,
        action="staff.created",
        entity_type="user",
        entity_id=user.id,
        actor=actor.actor if actor else SYSTEM_ACTOR,
        details={"roles": sorted(role_codes), "email": email_n, "facility_id": str(scope) if scope else None},
    )
    db.flush()
    return user


def update_staff(
    db: Session,
    *,
    actor: Principal,
    user_id: uuid.UUID,
    full_name: str | None = None,
    phone: str | None = None,
    is_active: bool | None = None,
    role_codes: list[str] | None = None,
    password: str | None = None,
    facility_id: uuid.UUID | None = None,
) -> User:
    user = db.get(User, user_id, with_for_update=True)
    if user is None:
        raise NotFound("Staff member not found.")
    existing = set(user_role_codes(db, user.id))
    _guard_privileged(actor, existing | set(role_codes or []))
    scope = _grant_scope(db, actor, facility_id)
    if scope is not None:
        grant_venues = set(db.scalars(select(UserRole.facility_id).where(UserRole.user_id == user.id)))
        if None in grant_venues:
            raise Forbidden("This account is managed centrally by an owner.", code="global_account")
        # Passwords and activation are account-wide: only accounts that exist solely at this venue.
        if grant_venues != {scope}:
            raise Forbidden("This account belongs to another venue.", code="outside_scope")
    changes: dict[str, object] = {}
    if full_name is not None:
        user.full_name = full_name.strip()
        changes["full_name"] = user.full_name
    if phone is not None:
        user.phone_e164 = customers.normalize_phone(phone) if phone else None
        changes["phone"] = bool(user.phone_e164)
    if is_active is not None and is_active != user.is_active:
        if user.id == actor.id and not is_active:
            raise RuleViolation("You cannot deactivate your own account.", code="self_deactivation")
        user.is_active = is_active
        changes["is_active"] = is_active
        if not is_active:
            _revoke_user_sessions(db, user.id, reason="user_deactivated")
    if role_codes is not None:
        roles = _roles_by_code(db, role_codes)
        if "owner" in existing and "owner" not in role_codes:
            _ensure_other_owner(db, user.id)
        stmt = delete(UserRole).where(UserRole.user_id == user.id)
        if scope is not None:  # venue managers replace only their venue's grants
            stmt = stmt.where(UserRole.facility_id == scope)
        db.execute(stmt)
        for role in roles:
            db.add(UserRole(user_id=user.id, role_id=role.id, facility_id=scope))
        changes["roles"] = sorted(role_codes)
    if password is not None:
        _validate_password(password, user.email)
        user.password_hash = hash_password(password)
        user.password_changed_at = clock.now()
        changes["password"] = "changed"  # noqa: S105 — audit marker, not a secret
        # Anyone holding an old session (e.g. the reason the password was reset) is signed out.
        _revoke_user_sessions(
            db, user.id, reason="password_changed", keep=actor.session_id if actor.id == user.id else None
        )
    if is_active is False and "owner" in existing:
        _ensure_other_owner(db, user.id)
    audit(db, action="staff.updated", entity_type="user", entity_id=user.id, actor=actor.actor, details=changes)
    db.flush()
    return user


def _ensure_other_owner(db: Session, excluding_user_id: uuid.UUID) -> None:
    # Serialise owner removals; held until commit, and the count below then sees other committed removals.
    db.execute(select(func.pg_advisory_xact_lock(_OWNER_CHANGE_LOCK)))
    others = db.scalar(
        select(func.count())
        .select_from(UserRole)
        .join(Role, Role.id == UserRole.role_id)
        .join(User, User.id == UserRole.user_id)
        .where(Role.code == "owner", User.is_active.is_(True), UserRole.user_id != excluding_user_id)
    )
    if not others:
        raise RuleViolation("At least one active owner is required.", code="last_owner")

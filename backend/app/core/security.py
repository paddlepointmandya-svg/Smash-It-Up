"""Password hashing, access tokens, refresh tokens and HMAC signing."""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import uuid
from datetime import timedelta
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from app.core import clock
from app.core.config import get_settings
from app.core.errors import Unauthorized

_hasher = PasswordHasher()  # argon2id with library-recommended parameters
_dummy_hash: str | None = None


# --- Passwords -------------------------------------------------------------------------------------
def hash_password(plain: str) -> str:
    return _hasher.hash(plain)


def verify_password(hashed: str, plain: str) -> bool:
    try:
        return _hasher.verify(hashed, plain)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def password_needs_rehash(hashed: str) -> bool:
    return _hasher.check_needs_rehash(hashed)


def burn_password_check(plain: str) -> None:
    """Spend the same time as a real verify so unknown emails are not distinguishable by timing."""
    global _dummy_hash
    if _dummy_hash is None:
        _dummy_hash = _hasher.hash(secrets.token_urlsafe(16))
    verify_password(_dummy_hash, plain)


# --- Access tokens (JWT) -------------------------------------------------------------------------
def create_access_token(*, subject: str, principal_type: str, session_id: str) -> tuple[str, int]:
    s = get_settings()
    issued = clock.now()
    ttl = s.access_token_ttl_seconds
    payload = {
        "sub": subject,
        "typ": principal_type,
        "sid": session_id,
        "iat": int(issued.timestamp()),
        "exp": int((issued + timedelta(seconds=ttl)).timestamp()),
        "iss": s.jwt_issuer,
        "aud": s.jwt_audience,
        "jti": uuid.uuid4().hex,
    }
    return jwt.encode(payload, s.jwt_secret, algorithm="HS256"), ttl


def decode_access_token(token: str) -> dict[str, Any]:
    """Verify signature/issuer/audience with PyJWT; check expiry against the app clock."""
    s = get_settings()
    try:
        claims: dict[str, Any] = jwt.decode(
            token,
            s.jwt_secret,
            algorithms=["HS256"],
            audience=s.jwt_audience,
            issuer=s.jwt_issuer,
            options={
                "require": ["exp", "iat", "sub", "sid", "typ"],
                "verify_exp": False,  # checked below against clock.now()
                "verify_iat": False,
                "verify_nbf": False,
            },
        )
    except jwt.PyJWTError as exc:
        raise Unauthorized("Your session is invalid. Please sign in again.", code="token_invalid") from exc
    if int(claims["exp"]) <= int(clock.now().timestamp()):
        raise Unauthorized("Your session has expired.", code="token_expired")
    return claims


# --- Refresh tokens ----------------------------------------------------------------------------------
def new_refresh_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# --- HMAC helpers ------------------------------------------------------------------------------------
def hmac_sha256_hex(secret: str, message: bytes | str) -> str:
    data = message.encode() if isinstance(message, str) else message
    return hmac.new(secret.encode(), data, hashlib.sha256).hexdigest()


def refresh_token_mac(session_id: uuid.UUID, generation: int) -> str:
    """MAC binding a refresh token to (session, generation): genuine old tokens are recognisable, forgeries not."""
    return hmac_sha256_hex(get_settings().jwt_secret, f"refresh-token:{session_id}:{generation}")


def otp_code_hash(challenge_id: uuid.UUID, code: str) -> str:
    return hmac_sha256_hex(get_settings().otp_secret, f"{challenge_id}:{code}")


def sign_value(value: str, *, purpose: str, length: int = 22) -> str:
    """Short URL-safe HMAC used in signed links (e.g. booking QR). 22 chars ≈ 131 bits."""
    key = get_settings().link_signing_secret.encode()
    digest = hmac.new(key, f"{purpose}:{value}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).decode().rstrip("=")[:length]


def verify_signed_value(value: str, token: str | None, *, purpose: str, length: int = 22) -> bool:
    if not token:
        return False
    return hmac.compare_digest(sign_value(value, purpose=purpose, length=length), token)

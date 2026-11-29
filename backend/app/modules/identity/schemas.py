from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class OtpRequestIn(BaseModel):
    phone: str = Field(min_length=6, max_length=20, examples=["+91 98765 43210"])


class OtpRequestOut(BaseModel):
    challenge_id: uuid.UUID
    phone_masked: str
    expires_in: int
    resend_after: int
    dev_code: str | None = Field(default=None, description="Only outside production when OTP_DEV_ECHO=true")


class OtpVerifyIn(BaseModel):
    challenge_id: uuid.UUID
    code: str = Field(pattern=r"^\d{6}$")
    full_name: str | None = Field(default=None, max_length=120)


class StaffLoginIn(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=256)


class PrincipalOut(BaseModel):
    type: Literal["user", "customer"]
    id: uuid.UUID
    name: str | None
    email: str | None = None
    phone_masked: str | None = None
    roles: list[str] = []
    permissions: list[str] = []


class TokenOut(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"  # noqa: S105 — OAuth token type, not a secret
    expires_in: int
    principal: PrincipalOut


class StaffCreateIn(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    full_name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=10, max_length=128)
    phone: str | None = Field(default=None, max_length=20)
    roles: list[str] = Field(min_length=1)


class StaffUpdateIn(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=120)
    phone: str | None = Field(default=None, max_length=20)
    is_active: bool | None = None
    roles: list[str] | None = Field(default=None, min_length=1)
    password: str | None = Field(default=None, min_length=10, max_length=128)


class StaffOut(BaseModel):
    id: uuid.UUID
    email: str
    full_name: str
    phone_e164: str | None
    is_active: bool
    roles: list[str]
    last_login_at: datetime | None
    created_at: datetime


class RoleOut(BaseModel):
    code: str
    name: str
    description: str | None
    permissions: list[str]

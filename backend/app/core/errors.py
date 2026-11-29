"""Domain errors and the uniform JSON error envelope.

Every error response has the shape ``{"error": {"code": str, "message": str, "details": {...}}}``.
``code`` values are stable and documented in docs/API_SPECIFICATION.md.
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger("courtos.errors")


class AppError(Exception):
    status_code: int = 400
    code: str = "bad_request"
    default_message: str = "The request could not be processed."

    def __init__(
        self,
        message: str | None = None,
        *,
        code: str | None = None,
        status_code: int | None = None,
        details: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        self.message = message or self.default_message
        if code:
            self.code = code
        if status_code:
            self.status_code = status_code
        self.details = details or {}
        self.headers = headers
        super().__init__(self.message)


class NotFound(AppError):
    status_code = 404
    code = "not_found"
    default_message = "Not found."


class Unauthorized(AppError):
    status_code = 401
    code = "unauthorized"
    default_message = "Please sign in to continue."


class Forbidden(AppError):
    status_code = 403
    code = "forbidden"
    default_message = "You do not have permission to do that."


class Conflict(AppError):
    status_code = 409
    code = "conflict"
    default_message = "The request conflicts with the current state."


class RuleViolation(AppError):
    status_code = 422
    code = "rule_violation"
    default_message = "The request breaks a business rule."


class RateLimited(AppError):
    status_code = 429
    code = "rate_limited"
    default_message = "Too many attempts. Please wait and try again."

    def __init__(self, message: str | None = None, *, retry_after: int, **kwargs: Any) -> None:
        details = {"retry_after": retry_after, **kwargs.pop("details", {})}
        super().__init__(message, details=details, headers={"Retry-After": str(retry_after)}, **kwargs)


def error_body(code: str, message: str, details: dict[str, Any] | None = None) -> dict[str, Any]:
    return {"error": {"code": code, "message": message, "details": details or {}}}


async def _app_error_handler(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, AppError)
    return JSONResponse(
        status_code=exc.status_code, content=error_body(exc.code, exc.message, exc.details), headers=exc.headers
    )


async def _validation_handler(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RequestValidationError)
    # Never echo submitted values back (they may contain passwords/OTPs): keep loc/msg/type only.
    errors = [
        {"loc": [str(p) for p in e.get("loc", ())], "msg": e.get("msg", ""), "type": e.get("type", "")}
        for e in exc.errors()
    ]
    return JSONResponse(
        status_code=422, content=error_body("validation_error", "Some fields are invalid.", {"errors": errors})
    )


_HTTP_CODES = {401: "unauthorized", 403: "forbidden", 404: "not_found", 405: "method_not_allowed"}


async def _http_handler(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, StarletteHTTPException)
    return JSONResponse(
        status_code=exc.status_code,
        content=error_body(_HTTP_CODES.get(exc.status_code, "http_error"), str(exc.detail)),
        headers=getattr(exc, "headers", None),
    )


async def _integrity_handler(_: Request, exc: Exception) -> JSONResponse:
    # A database constraint caught something the service layer did not: report the constraint name only
    # (never SQL or values) — the data was rejected, nothing was written.
    orig = getattr(exc, "orig", None)
    diag = getattr(orig, "diag", None)
    constraint = getattr(diag, "constraint_name", None)
    log.warning("integrity_error", extra={"constraint": constraint})
    return JSONResponse(
        status_code=409,
        content=error_body(
            "constraint_violation",
            "That change conflicts with existing data or a database rule.",
            {"constraint": constraint} if constraint else None,
        ),
    )


async def _unhandled_handler(_: Request, exc: Exception) -> JSONResponse:
    log.exception("unhandled_error", exc_info=exc)
    return JSONResponse(
        status_code=500, content=error_body("internal_error", "Something went wrong. Please try again.")
    )


# Starlette 1.0 removed decorator-style registration; handlers are passed to the app constructor.
EXCEPTION_HANDLERS = {
    AppError: _app_error_handler,
    RequestValidationError: _validation_handler,
    StarletteHTTPException: _http_handler,
    IntegrityError: _integrity_handler,
    Exception: _unhandled_handler,
}

"""Per-request context (request id, client ip, user agent) and the ASGI middleware that sets it."""

from __future__ import annotations

import re
import uuid
from contextvars import ContextVar
from dataclasses import dataclass

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send


@dataclass(frozen=True)
class RequestContext:
    request_id: str
    ip: str | None
    user_agent: str | None


_ctx: ContextVar[RequestContext | None] = ContextVar("courtos_request_ctx", default=None)
_RID_RE = re.compile(r"^[A-Za-z0-9._-]{8,64}$")

_SECURITY_HEADERS = {
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "camera=(self), microphone=(), geolocation=()",
    "cache-control": "no-store",
}


def current() -> RequestContext | None:
    return _ctx.get()


class RequestContextMiddleware:
    """Pure ASGI middleware (no BaseHTTPMiddleware): request id + security headers."""

    def __init__(self, app: ASGIApp, *, hsts: bool = False) -> None:
        self.app = app
        self.hsts = hsts

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = {k.lower(): v for k, v in scope.get("headers", [])}
        rid = headers.get(b"x-request-id", b"").decode("latin-1")
        if not _RID_RE.fullmatch(rid):
            rid = uuid.uuid4().hex
        client = scope.get("client")
        ua = headers.get(b"user-agent", b"").decode("latin-1")[:400] or None
        token = _ctx.set(RequestContext(request_id=rid, ip=client[0] if client else None, user_agent=ua))

        async def send_wrapper(message: Message) -> None:
            if message["type"] == "http.response.start":
                h = MutableHeaders(scope=message)
                h["x-request-id"] = rid
                for name, value in _SECURITY_HEADERS.items():
                    if name not in h:
                        h[name] = value
                if self.hsts:
                    h["strict-transport-security"] = "max-age=31536000; includeSubDomains"
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            _ctx.reset(token)

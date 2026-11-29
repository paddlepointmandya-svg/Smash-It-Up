"""FastAPI application factory."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app import __version__
from app.core.config import get_settings
from app.core.context import RequestContextMiddleware
from app.core.errors import EXCEPTION_HANDLERS
from app.core.logging import configure_logging
from app.models import all as _all_models  # noqa: F401 — register every table for FK resolution
from app.modules.audit.router import router as audit_router
from app.modules.identity.router import router as auth_router
from app.modules.identity.router import staff_router
from app.modules.system.router import router as system_router


def _routers() -> list[APIRouter]:
    routers = [system_router, auth_router, staff_router, audit_router]
    try:  # Phase 2+ modules register themselves here when present.
        from app.modules.registry import extra_routers

        routers.extend(extra_routers())
    except ModuleNotFoundError:
        pass
    return routers


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level, settings.log_json)

    middleware = [
        Middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origins,
            allow_credentials=True,
            allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
            allow_headers=[
                "Authorization",
                "Content-Type",
                "Idempotency-Key",
                "X-Requested-With",
                "X-Facility",
                "X-Request-ID",
            ],
            expose_headers=["X-Request-ID", "Retry-After"],
            max_age=600,
        ),
    ]
    if settings.is_production:
        middleware.insert(0, Middleware(TrustedHostMiddleware, allowed_hosts=settings.allowed_hosts))

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        sweeper = None
        if settings.sweeper_interval_minutes > 0:
            from app.web import Sweeper

            sweeper = Sweeper(settings.sweeper_interval_minutes)
            sweeper.start()
        yield
        if sweeper is not None:
            sweeper.stop()

    app = FastAPI(
        lifespan=lifespan,
        title="Smash It Up CourtOS API",
        version=__version__,
        docs_url="/api/docs",
        redoc_url=None,
        openapi_url="/api/openapi.json",
        middleware=middleware,
        exception_handlers=EXCEPTION_HANDLERS,  # type: ignore[arg-type]
    )
    api = APIRouter(prefix="/api/v1")
    for router in _routers():
        api.include_router(router)
    app.include_router(api)
    if settings.static_dir:  # single-service hosting: the API also serves the web app (same origin)
        from app.web import mount_web_app

        mount_web_app(app, settings.static_dir)
    # Request context wraps the *whole* stack, including Starlette's ServerErrorMiddleware, so unhandled errors
    # are logged with their request id and the generated 500 still carries X-Request-ID + security headers.
    build_stack = app.build_middleware_stack
    app.build_middleware_stack = lambda: RequestContextMiddleware(build_stack(), hsts=settings.is_deployed)  # type: ignore[method-assign]
    return app


app = create_app()

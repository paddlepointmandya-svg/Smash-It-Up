"""Application settings — 12-factor, environment driven.

Every value can be set via an environment variable of the same name (case-insensitive),
e.g. ``DATABASE_URL``, ``JWT_SECRET``. List values use JSON: ``CORS_ORIGINS=["https://book.example.in"]``.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

INSECURE_DEFAULT_SECRET = "dev-only-insecure-secret-change-me"  # noqa: S105 — sentinel, rejected in production


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # --- Runtime ---
    app_env: Literal["development", "test", "staging", "production"] = "development"
    app_name: str = "Smash It Up CourtOS"
    debug: bool = False
    log_level: str = "INFO"
    log_json: bool = True

    # --- Database ---
    database_url: str = "postgresql+psycopg://courtos:courtos_local_dev@127.0.0.1:5432/courtos_dev"
    db_pool_size: int = 10
    db_max_overflow: int = 10
    db_echo: bool = False

    # --- Single-service hosting (e.g. Render free + Neon) ---
    static_dir: str | None = None  # built web app to serve from the API process (same origin, no nginx)
    sweeper_interval_minutes: int = 0  # >0: run the hold/no-show sweeper in-process every N minutes
    # Customer self-booking needs a real payment provider in deployed environments; until then customers see
    # availability and book through reception.
    online_booking_enabled: bool = True

    # --- HTTP ---
    public_base_url: str = "http://localhost:5173"  # SPA origin used in QR codes and links
    cors_origins: list[str] = ["http://localhost:5173"]
    allowed_hosts: list[str] = ["*"]
    default_facility_slug: str = "smash-it-up"

    # --- Auth tokens & sessions ---
    jwt_secret: str = INSECURE_DEFAULT_SECRET
    jwt_issuer: str = "courtos"
    jwt_audience: str = "courtos-api"
    access_token_ttl_seconds: int = 15 * 60
    staff_session_ttl_seconds: int = 12 * 3600
    staff_session_absolute_seconds: int = 24 * 3600
    customer_session_ttl_seconds: int = 30 * 24 * 3600
    customer_session_absolute_seconds: int = 90 * 24 * 3600
    refresh_reuse_grace_seconds: int = 30
    cookie_secure: bool = False

    # --- OTP ---
    otp_secret: str = INSECURE_DEFAULT_SECRET
    otp_ttl_seconds: int = 300
    otp_max_attempts: int = 5
    otp_resend_cooldown_seconds: int = 30
    otp_max_per_phone_window: int = 3
    otp_phone_window_seconds: int = 600
    otp_max_per_phone_day: int = 10
    otp_max_per_ip_hour: int = 20
    otp_dev_echo: bool = False
    default_phone_region: str = "IN"

    # --- Staff login protection ---
    login_max_failures: int = 5
    login_lockout_seconds: int = 15 * 60

    # --- Signed links (booking QR / receipts) ---
    link_signing_secret: str = INSECURE_DEFAULT_SECRET

    # --- Integrations (mock/console only until Phases 4 and 7) ---
    payment_provider: Literal["mock"] = "mock"
    mock_webhook_secret: str = INSECURE_DEFAULT_SECRET
    notification_provider: Literal["console"] = "console"

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def is_deployed(self) -> bool:
        """Reachable by other people (staging or production): no development conveniences."""
        return self.app_env in ("staging", "production")

    @property
    def dev_routes_enabled(self) -> bool:
        """The mock gateway confirms bookings without money: local development and tests only."""
        return self.app_env in ("development", "test") and self.payment_provider == "mock"

    @property
    def otp_echo_enabled(self) -> bool:
        return self.otp_dev_echo and self.app_env in ("development", "test")

    @field_validator("database_url")
    @classmethod
    def _sqlalchemy_url(cls, value: str) -> str:
        """Accept provider URLs (Neon/Render give postgres:// or postgresql://) and pin the psycopg 3 driver."""
        for prefix in ("postgres://", "postgresql://"):
            if value.startswith(prefix):
                return "postgresql+psycopg://" + value[len(prefix) :]
        return value

    @model_validator(mode="after")
    def _guard_deployed(self) -> Settings:
        if not self.is_deployed:
            return self
        problems: list[str] = []
        secrets = ["jwt_secret", "otp_secret", "link_signing_secret"]
        if self.payment_provider == "mock":
            secrets.append("mock_webhook_secret")  # signed mock webhooks would confirm bookings for free
        for name in secrets:
            value = getattr(self, name)
            if value == INSECURE_DEFAULT_SECRET or len(value) < 32:
                problems.append(f"{name.upper()} must be a unique secret of at least 32 characters")
        if len({getattr(self, name) for name in secrets}) < len(secrets):
            problems.append(f"{', '.join(n.upper() for n in secrets)} must all differ")
        if self.otp_dev_echo:
            problems.append("OTP_DEV_ECHO must be false")
        if self.online_booking_enabled and self.payment_provider == "mock":
            problems.append("ONLINE_BOOKING_ENABLED needs a real payment provider (set it to false until Razorpay)")
        if self.debug:
            problems.append("DEBUG must be false")
        if not self.cookie_secure:
            problems.append("COOKIE_SECURE must be true (serve over HTTPS)")
        if self.is_production:
            if self.payment_provider == "mock":
                problems.append("PAYMENT_PROVIDER=mock is not allowed in production (Razorpay adapter: Phase 4)")
            if self.notification_provider == "console":
                problems.append("NOTIFICATION_PROVIDER=console would log OTPs; a real channel is required (Phase 7)")
            if "*" in self.allowed_hosts:
                problems.append("ALLOWED_HOSTS must list real hostnames")
        if problems:
            raise ValueError(f"Unsafe {self.app_env} configuration: " + "; ".join(problems))
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()

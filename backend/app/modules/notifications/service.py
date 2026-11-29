"""Notification adapters. Phase 1–6: console adapter (development only). Phase 7: WhatsApp/SMS/email.

Production refuses to start with the console adapter (it would log OTPs) — see Settings._guard_production.
"""

from __future__ import annotations

import logging
from collections import deque
from dataclasses import dataclass
from typing import Protocol

from app.core.config import get_settings

log = logging.getLogger("courtos.notifications")


@dataclass(frozen=True)
class SentMessage:
    channel: str
    to: str
    template: str
    data: dict[str, str]


class Notifier(Protocol):
    def send_otp(self, phone_e164: str, code: str) -> None: ...

    def send_template(self, phone_e164: str, template: str, data: dict[str, str]) -> None: ...


class ConsoleNotifier:
    """Logs messages and keeps the last 200 in memory (tests read ``outbox``)."""

    def __init__(self) -> None:
        self.outbox: deque[SentMessage] = deque(maxlen=200)

    def send_otp(self, phone_e164: str, code: str) -> None:
        self.outbox.append(SentMessage("console", phone_e164, "otp_login", {"code": code}))
        log.info("DEV OTP for ****%s: %s (console adapter — never used in production)", phone_e164[-4:], code)

    def send_template(self, phone_e164: str, template: str, data: dict[str, str]) -> None:
        self.outbox.append(SentMessage("console", phone_e164, template, data))
        log.info("DEV notification %s to ****%s", template, phone_e164[-4:])


_console = ConsoleNotifier()


def get_notifier() -> ConsoleNotifier:
    provider = get_settings().notification_provider
    if provider == "console":
        return _console
    raise RuntimeError(f"Unsupported notification provider: {provider}")

"""Human-friendly identifiers."""

from __future__ import annotations

import secrets

# Crockford base32: no I, L, O, U → easy to read aloud at the reception desk.
CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
_QR_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz"
_CROCKFORD_FIX = str.maketrans({"O": "0", "I": "1", "L": "1"})


def booking_reference(prefix: str = "SIU") -> str:
    return f"{prefix}-" + "".join(secrets.choice(CROCKFORD) for _ in range(6))


def normalize_reference(raw: str) -> str:
    """Accept what staff type or scan: lowercase, missing dash, O/I/L typos."""
    value = raw.strip().upper().replace(" ", "")
    if "-" not in value and len(value) == 9:
        value = f"{value[:3]}-{value[3:]}"
    prefix, _, code = value.partition("-")
    return f"{prefix}-{code.translate(_CROCKFORD_FIX)}" if code else value


def qr_slug(length: int = 10) -> str:
    return "".join(secrets.choice(_QR_ALPHABET) for _ in range(length))

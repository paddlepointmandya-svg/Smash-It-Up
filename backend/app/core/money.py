"""Money helpers. All amounts are integer paise (₹1 = 100 paise). No floats, ever."""

from __future__ import annotations


def _div_round_half_up(numerator: int, denominator: int) -> int:
    if denominator <= 0:
        raise ValueError("denominator must be positive")
    if numerator < 0:
        return -_div_round_half_up(-numerator, denominator)
    q, r = divmod(numerator, denominator)
    return q + (1 if 2 * r >= denominator else 0)


def gst_inclusive_portion(amount_paise: int, rate_bps: int) -> int:
    """GST contained in a GST-inclusive amount. 18% → rate_bps=1800. ₹118.00 → ₹18.00."""
    if amount_paise < 0 or rate_bps < 0:
        raise ValueError("amount and rate must be non-negative")
    if amount_paise == 0 or rate_bps == 0:
        return 0
    return _div_round_half_up(amount_paise * rate_bps, 10_000 + rate_bps)


def percent_of(amount_paise: int, percent: int) -> int:
    if not 0 <= percent <= 100:
        raise ValueError("percent must be within 0..100")
    return _div_round_half_up(amount_paise * percent, 100)


def prorate_rate(rate_per_hour_paise: int, minutes: int) -> int:
    return _div_round_half_up(rate_per_hour_paise * minutes, 60)


def format_inr(paise: int) -> str:
    """Indian digit grouping: 123456789 paise → '₹12,34,567.89'."""
    sign = "-" if paise < 0 else ""
    rupees, p = divmod(abs(paise), 100)
    digits = str(rupees)
    if len(digits) > 3:
        head, tail = digits[:-3], digits[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        digits = ",".join([*groups, tail])
    return f"{sign}₹{digits}.{p:02d}"

import uuid
from dataclasses import dataclass, field
from datetime import date

from app.modules.facilities.pricing import quote_price
from tests.helpers import ist

COURT_A, COURT_B = uuid.uuid4(), uuid.uuid4()


@dataclass
class Rule:
    name: str
    days_of_week: list[int]
    start_minute: int
    end_minute: int
    rate_per_hour_paise: int
    priority: int = 0
    court_id: uuid.UUID | None = None
    valid_from: date | None = None
    valid_to: date | None = None
    is_active: bool = True
    _: list = field(default_factory=list)


BASE = [
    Rule("Off-peak", [0, 1, 2, 3, 4], 360, 1020, 40_000),
    Rule("Peak", [0, 1, 2, 3, 4], 1020, 1380, 60_000),
    Rule("Weekend", [5, 6], 360, 1380, 60_000),
]


def q(rules, start, end, court=COURT_A):
    return quote_price(rules, court_id=court, start_local=start, end_local=end)


def test_booking_spanning_peak_boundary_is_prorated():
    quote = q(BASE, ist(2026, 12, 1, 16, 30), ist(2026, 12, 1, 17, 30))  # Tue
    assert quote.total_paise == 20_000 + 30_000
    assert quote.labels == ("Off-peak", "Peak")


def test_weekend_rate():
    assert q(BASE, ist(2026, 12, 5, 10), ist(2026, 12, 5, 11, 30)).total_paise == 90_000  # Sat 90 min


def test_uncovered_segment_makes_slot_unpriceable():
    assert q(BASE, ist(2026, 12, 1, 22, 30), ist(2026, 12, 1, 23, 30)) is None


def test_priority_and_validity_window():
    holiday = Rule(
        "Holiday",
        [0, 1, 2, 3, 4, 5, 6],
        360,
        1380,
        80_000,
        priority=10,
        valid_from=date(2026, 12, 25),
        valid_to=date(2026, 12, 25),
    )
    rules = [*BASE, holiday]
    assert q(rules, ist(2026, 12, 25, 10), ist(2026, 12, 25, 11)).total_paise == 80_000
    assert q(rules, ist(2026, 12, 24, 10), ist(2026, 12, 24, 11)).total_paise == 40_000


def test_court_specific_rule_wins_tie():
    premium = Rule("Court A premium", [0, 1, 2, 3, 4], 360, 1020, 45_000, court_id=COURT_A)
    rules = [*BASE, premium]
    assert q(rules, ist(2026, 12, 1, 10), ist(2026, 12, 1, 11), COURT_A).total_paise == 45_000
    assert q(rules, ist(2026, 12, 1, 10), ist(2026, 12, 1, 11), COURT_B).total_paise == 40_000


def test_inactive_rules_ignored():
    rules = [Rule("Off", [0, 1, 2, 3, 4, 5, 6], 0, 1440, 1_000, is_active=False)]
    assert q(rules, ist(2026, 12, 1, 10), ist(2026, 12, 1, 11)) is None

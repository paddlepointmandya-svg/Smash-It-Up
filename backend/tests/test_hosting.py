"""Single-service hosting (Render free + Neon): URL normalisation, web app serving, online-booking switch."""

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core import clock
from app.core.config import Settings, get_settings
from tests.conftest import auth, customer_token, staff_token
from tests.helpers import ist

API = "/api/v1"
STRONG = {
    "jwt_secret": "j" * 40,
    "otp_secret": "o" * 40,
    "link_signing_secret": "l" * 40,
    "mock_webhook_secret": "m" * 40,
}


@pytest.mark.parametrize(
    "url",
    [
        "postgresql://u:p@ep-x.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
        "postgres://u:p@ep-x.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
    ],
)
def test_provider_database_urls_use_psycopg(url):
    s = Settings(database_url=url, _env_file=None)
    assert s.database_url.startswith("postgresql+psycopg://u:p@ep-x") and s.database_url.endswith("sslmode=require")


def test_deployed_mock_payments_require_online_booking_off():
    with pytest.raises(ValidationError, match="ONLINE_BOOKING_ENABLED"):
        Settings(app_env="staging", cookie_secure=True, otp_dev_echo=False, _env_file=None, **STRONG)
    assert not Settings(
        app_env="staging",
        cookie_secure=True,
        otp_dev_echo=False,
        online_booking_enabled=False,
        _env_file=None,
        **STRONG,
    ).online_booking_enabled


@pytest.fixture
def booking_off(monkeypatch):
    monkeypatch.setenv("ONLINE_BOOKING_ENABLED", "false")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_online_booking_switch(client, seeded, booking_off):
    clock.freeze(datetime(2026, 12, 1, 4, 30, tzinfo=UTC))
    facility = client.get(f"{API}/public/facilities/smash-it-up").json()
    assert facility["online_booking_enabled"] is False
    court = facility["courts"][0]["id"]
    slots = client.get(
        f"{API}/public/facilities/smash-it-up/availability", params={"date": "2026-12-02", "duration_minutes": 60}
    )
    assert slots.status_code == 200  # availability stays public
    r = client.post(
        f"{API}/me/bookings",
        headers=auth(customer_token(client)),
        json={"court_id": court, "start_at": ist(2026, 12, 2, 18).isoformat(), "duration_minutes": 60},
    )
    assert r.status_code == 409 and r.json()["error"]["code"] == "online_booking_disabled"
    r = client.post(  # reception still books
        f"{API}/admin/bookings",
        headers=auth(staff_token(client)),
        json={"court_id": court, "start_at": ist(2026, 12, 2, 18).isoformat(), "duration_minutes": 60, "name": "Ravi"},
    )
    assert r.status_code == 201


@pytest.fixture
def web_dir(tmp_path, monkeypatch):
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<!doctype html><title>CourtOS</title>")
    (tmp_path / "assets" / "app-abc123.js").write_text("console.log(1)")
    (tmp_path / "favicon.svg").write_text("<svg/>")
    monkeypatch.setenv("STATIC_DIR", str(tmp_path))
    get_settings.cache_clear()
    yield tmp_path
    get_settings.cache_clear()


def test_api_process_serves_the_web_app(web_dir, seeded):
    from app.main import create_app

    c = TestClient(create_app())
    page = c.get("/booking/SIU-ABC123?k=x")  # SPA route → index.html
    assert page.status_code == 200 and "CourtOS" in page.text
    assert (
        page.headers["cache-control"] == "no-cache"
        and "frame-ancestors 'none'" in page.headers["content-security-policy"]
    )
    asset = c.get("/assets/app-abc123.js")
    assert asset.status_code == 200 and "immutable" in asset.headers["cache-control"]
    assert c.get("/assets/missing.js").status_code == 404  # never index.html for a missing chunk
    assert c.get("/../../etc/passwd").status_code in (200, 404) and "root:" not in c.get("/../../etc/passwd").text
    assert c.get(f"{API}/nope").status_code == 404 and c.get(f"{API}/nope").json()["error"]["code"]
    assert c.get(f"{API}/health").json()["status"] == "ok"


def test_owner_edits_venue_details_shown_to_players(client, seeded):
    clock.freeze(datetime(2026, 12, 1, 4, 30, tzinfo=UTC))
    owner = staff_token(client)
    body = client.get(f"{API}/admin/settings/venue", headers=auth(owner)).json()
    body |= {"phone": "98450 12345", "address_line1": "Paddle Point", "city": "Mandya", "state": "Karnataka"}
    r = client.put(f"{API}/admin/settings/venue", headers=auth(owner), json=body)
    assert r.status_code == 200 and r.json()["phone"] == "+919845012345"
    public = client.get(f"{API}/public/facilities/smash-it-up").json()
    assert public["phone"] == "+919845012345" and "Mandya" in ", ".join(public["address"]) and public["maps_url"]

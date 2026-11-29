from datetime import UTC, datetime

from sqlalchemy import select

from app.core import clock
from app.modules.audit.models import AuditLog
from app.modules.customers.models import Customer
from app.modules.identity.models import AuthSession
from tests.conftest import CSRF, OWNER_EMAIL, OWNER_PASSWORD, auth, customer_token, staff_token

API = "/api/v1"


def use_refresh_cookie(client, value: str) -> None:
    """Replace the jar contents (httpx2 keeps server- and client-set cookies as separate entries)."""
    client.cookies.clear()
    client.cookies.set("siu_rt_staff", value, path="/api/v1/auth")


# --- staff login -------------------------------------------------------------------------------------
def test_staff_login_returns_token_cookie_and_permissions(client, seeded):
    r = client.post(f"{API}/auth/staff/login", json={"email": "OWNER@smashitup.in ", "password": OWNER_PASSWORD})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["principal"]["roles"] == ["owner"]
    assert "payments.refund" in body["principal"]["permissions"]
    assert "siu_rt_staff" in r.cookies
    me = client.get(f"{API}/auth/me", headers=auth(body["access_token"]))
    assert me.status_code == 200 and me.json()["email"] == OWNER_EMAIL


def test_staff_login_rejects_bad_password_and_unknown_email_identically(client, seeded):
    a = client.post(f"{API}/auth/staff/login", json={"email": OWNER_EMAIL, "password": "nope-nope-nope"})
    b = client.post(f"{API}/auth/staff/login", json={"email": "ghost@smashitup.in", "password": "nope-nope-nope"})
    assert a.status_code == b.status_code == 401
    assert a.json()["error"]["code"] == b.json()["error"]["code"] == "invalid_credentials"


def test_staff_lockout_after_five_failures_then_recovers(client, seeded):
    clock.freeze(datetime(2026, 12, 1, 4, 0, tzinfo=UTC))
    for _ in range(5):
        client.post(f"{API}/auth/staff/login", json={"email": OWNER_EMAIL, "password": "wrong-password-x"})
    r = client.post(f"{API}/auth/staff/login", json={"email": OWNER_EMAIL, "password": OWNER_PASSWORD})
    # While locked, even the right password gets the generic answer: no lock-state or password oracle.
    assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_credentials"
    wrong = client.post(f"{API}/auth/staff/login", json={"email": OWNER_EMAIL, "password": "wrong-password-x"})
    unknown = client.post(f"{API}/auth/staff/login", json={"email": "nobody@smashitup.in", "password": "whatever-1"})
    assert wrong.json() == r.json() == unknown.json()
    clock.advance(minutes=16)
    assert (
        client.post(f"{API}/auth/staff/login", json={"email": OWNER_EMAIL, "password": OWNER_PASSWORD}).status_code
        == 200
    )


def test_expired_access_token_rejected(client, seeded):
    clock.freeze(datetime(2026, 12, 1, 4, 0, tzinfo=UTC))
    token = staff_token(client)
    clock.advance(minutes=16)
    r = client.get(f"{API}/auth/me", headers=auth(token))
    assert r.status_code == 401 and r.json()["error"]["code"] == "token_expired"


# --- refresh rotation ---------------------------------------------------------------------------------
def test_refresh_requires_csrf_header(client, seeded):
    staff_token(client)
    r = client.post(f"{API}/auth/refresh?audience=staff")
    assert r.status_code == 403 and r.json()["error"]["code"] == "csrf_failed"


def test_refresh_rotates_and_detects_reuse(client, seeded, db):
    clock.freeze(datetime(2026, 12, 1, 4, 0, tzinfo=UTC))
    staff_token(client)
    old_cookie = client.cookies.get("siu_rt_staff")
    clock.advance(minutes=5)
    r = client.post(f"{API}/auth/refresh?audience=staff", headers=CSRF)
    assert r.status_code == 200, r.text
    new_cookie = client.cookies.get("siu_rt_staff")
    assert new_cookie and new_cookie != old_cookie

    # Replaying the old token long after rotation = theft signal → whole session revoked.
    clock.advance(minutes=2)
    use_refresh_cookie(client, old_cookie)
    r = client.post(f"{API}/auth/refresh?audience=staff", headers=CSRF)
    assert r.status_code == 401
    session = db.scalar(select(AuthSession))
    assert session.revoked_at is not None and session.revoke_reason == "refresh_token_reuse"
    use_refresh_cookie(client, new_cookie)
    assert client.post(f"{API}/auth/refresh?audience=staff", headers=CSRF).status_code == 401


def test_parallel_tab_refresh_is_not_treated_as_theft(client, seeded, db):
    clock.freeze(datetime(2026, 12, 1, 4, 0, tzinfo=UTC))
    staff_token(client)
    old_cookie = client.cookies.get("siu_rt_staff")
    assert client.post(f"{API}/auth/refresh?audience=staff", headers=CSRF).status_code == 200
    use_refresh_cookie(client, old_cookie)
    r = client.post(f"{API}/auth/refresh?audience=staff", headers=CSRF)
    assert r.status_code == 401 and r.json()["error"]["code"] == "refresh_race"
    assert db.scalar(select(AuthSession)).revoked_at is None


def test_logout_revokes_session(client, seeded):
    token = staff_token(client)
    assert client.post(f"{API}/auth/logout?audience=staff", headers=CSRF).status_code == 204
    r = client.get(f"{API}/auth/me", headers=auth(token))
    assert r.status_code == 401 and r.json()["error"]["code"] == "session_invalid"


# --- customer OTP ------------------------------------------------------------------------------------
def test_otp_login_creates_customer_and_never_stores_code(client, seeded, db):
    r = client.post(f"{API}/auth/otp/request", json={"phone": "98765 43210"})
    assert r.status_code == 200
    body = r.json()
    assert body["phone_masked"] == "+91******3210"
    code = body["dev_code"]
    from app.modules.identity.models import OtpChallenge

    challenge = db.scalar(select(OtpChallenge))
    assert code not in challenge.code_hash
    r = client.post(
        f"{API}/auth/otp/verify", json={"challenge_id": body["challenge_id"], "code": code, "full_name": "Asha"}
    )
    assert r.status_code == 200 and r.json()["principal"]["type"] == "customer"
    customer = db.scalar(select(Customer))
    assert customer.phone_e164 == "+919876543210" and customer.full_name == "Asha"
    assert "siu_rt_customer" in r.cookies


def test_otp_invalid_phone_rejected(client, seeded):
    r = client.post(f"{API}/auth/otp/request", json={"phone": "12345"})
    assert r.status_code == 422


def test_otp_request_rate_limited(client, seeded):
    clock.freeze(datetime(2026, 12, 1, 4, 0, tzinfo=UTC))
    phone = {"phone": "+919000000001"}
    assert client.post(f"{API}/auth/otp/request", json=phone).status_code == 200
    r = client.post(f"{API}/auth/otp/request", json=phone)  # inside 30 s cooldown
    assert r.status_code == 429 and r.json()["error"]["code"] == "otp_rate_limited"
    assert int(r.headers["Retry-After"]) > 0
    clock.advance(seconds=31)
    assert client.post(f"{API}/auth/otp/request", json=phone).status_code == 200
    clock.advance(seconds=31)
    assert client.post(f"{API}/auth/otp/request", json=phone).status_code == 200
    clock.advance(seconds=31)
    r = client.post(f"{API}/auth/otp/request", json=phone)  # 4th within 10 minutes
    assert r.status_code == 429
    clock.advance(minutes=10)
    assert client.post(f"{API}/auth/otp/request", json=phone).status_code == 200


def test_otp_verify_locks_after_max_attempts(client, seeded):
    body = client.post(f"{API}/auth/otp/request", json={"phone": "+919000000002"}).json()
    wrong = "000000" if body["dev_code"] != "000000" else "111111"
    for i in range(4):
        r = client.post(f"{API}/auth/otp/verify", json={"challenge_id": body["challenge_id"], "code": wrong})
        assert r.status_code == 400 and r.json()["error"]["details"]["attempts_remaining"] == 4 - i
    r = client.post(f"{API}/auth/otp/verify", json={"challenge_id": body["challenge_id"], "code": wrong})
    assert r.status_code == 429 and r.json()["error"]["code"] == "otp_locked"
    # Even the right code no longer works.
    r = client.post(f"{API}/auth/otp/verify", json={"challenge_id": body["challenge_id"], "code": body["dev_code"]})
    assert r.status_code == 429


def test_otp_expires(client, seeded):
    clock.freeze(datetime(2026, 12, 1, 4, 0, tzinfo=UTC))
    body = client.post(f"{API}/auth/otp/request", json={"phone": "+919000000003"}).json()
    clock.advance(minutes=6)
    r = client.post(f"{API}/auth/otp/verify", json={"challenge_id": body["challenge_id"], "code": body["dev_code"]})
    assert r.status_code == 400 and r.json()["error"]["code"] == "otp_expired"


def test_otp_code_is_single_use(client, seeded):
    body = client.post(f"{API}/auth/otp/request", json={"phone": "+919000000004"}).json()
    payload = {"challenge_id": body["challenge_id"], "code": body["dev_code"]}
    assert client.post(f"{API}/auth/otp/verify", json=payload).status_code == 200
    assert client.post(f"{API}/auth/otp/verify", json=payload).json()["error"]["code"] == "otp_expired"


def test_customer_me_and_audit_trail(client, seeded, db):
    token = customer_token(client)
    me = client.get(f"{API}/auth/me", headers=auth(token)).json()
    assert me["type"] == "customer" and me["phone_masked"].endswith("3210")
    actions = set(db.scalars(select(AuditLog.action)))
    assert "auth.customer_login" in actions


def test_validation_errors_never_echo_input(client, seeded):
    r = client.post(f"{API}/auth/staff/login", json={"email": "a@b.co", "password": ""})
    assert r.status_code == 422
    assert "input" not in str(r.json()["error"]["details"])

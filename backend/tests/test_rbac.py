import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError

from app.modules.audit.models import AuditLog
from app.modules.identity.permissions import PERMISSIONS, ROLE_DEFINITIONS
from tests.conftest import auth, customer_token, make_staff, staff_token

API = "/api/v1"


def test_owner_has_every_permission(client, seeded):
    me = client.get(f"{API}/auth/me", headers=auth(staff_token(client))).json()
    assert set(me["permissions"]) == set(PERMISSIONS)


def test_reception_permissions_match_matrix(client, seeded, db):
    make_staff(db, "reception", "desk@smashitup.in")
    me = client.get(f"{API}/auth/me", headers=auth(staff_token(client, "desk@smashitup.in", "Staff-Pass-2026!"))).json()
    assert set(me["permissions"]) == set(ROLE_DEFINITIONS["reception"][2])
    assert "payments.refund" not in me["permissions"]


def test_admin_requires_a_token(client, seeded):
    r = client.get(f"{API}/admin/staff")
    assert r.status_code == 401 and r.json()["error"]["code"] == "unauthorized"


def test_customer_token_rejected_on_admin(client, seeded):
    r = client.get(f"{API}/admin/staff", headers=auth(customer_token(client)))
    assert r.status_code == 403 and r.json()["error"]["code"] == "staff_only"


def test_reception_cannot_manage_staff(client, seeded, db):
    make_staff(db, "reception", "desk@smashitup.in")
    token = staff_token(client, "desk@smashitup.in", "Staff-Pass-2026!")
    r = client.get(f"{API}/admin/staff", headers=auth(token))
    assert r.status_code == 403
    assert r.json()["error"]["details"]["missing_permissions"] == ["staff.manage"]


def test_manager_cannot_grant_owner_or_manager(client, seeded, db):
    make_staff(db, "manager", "mgr@smashitup.in")
    token = staff_token(client, "mgr@smashitup.in", "Staff-Pass-2026!")
    body = {"email": "x@smashitup.in", "full_name": "X", "password": "Long-Enough-1", "roles": ["owner"]}
    r = client.post(f"{API}/admin/staff", json=body, headers=auth(token))
    assert r.status_code == 403 and r.json()["error"]["code"] == "privileged_role"
    body["roles"] = ["reception"]
    assert client.post(f"{API}/admin/staff", json=body, headers=auth(token)).status_code == 201


def test_owner_creates_staff_and_deactivation_revokes_sessions(client, seeded, db):
    owner = staff_token(client)
    body = {"email": "desk2@smashitup.in", "full_name": "Desk", "password": "Long-Enough-1", "roles": ["reception"]}
    created = client.post(f"{API}/admin/staff", json=body, headers=auth(owner))
    assert created.status_code == 201, created.text
    desk = staff_token(client, "desk2@smashitup.in", "Long-Enough-1")
    r = client.patch(f"{API}/admin/staff/{created.json()['id']}", json={"is_active": False}, headers=auth(owner))
    assert r.status_code == 200 and r.json()["is_active"] is False
    assert client.get(f"{API}/auth/me", headers=auth(desk)).status_code == 401


def test_cannot_remove_last_owner(client, seeded):
    owner = staff_token(client)
    me = client.get(f"{API}/auth/me", headers=auth(owner)).json()
    r = client.patch(f"{API}/admin/staff/{me['id']}", json={"roles": ["manager"]}, headers=auth(owner))
    assert r.status_code == 422 and r.json()["error"]["code"] == "last_owner"


def test_weak_password_rejected(client, seeded):
    owner = staff_token(client)
    body = {"email": "w@smashitup.in", "full_name": "W", "password": "1234567890", "roles": ["reception"]}
    r = client.post(f"{API}/admin/staff", json=body, headers=auth(owner))
    assert r.status_code == 422 and r.json()["error"]["code"] == "weak_password"


def test_audit_log_is_append_only(client, seeded, db):
    staff_token(client)
    assert db.scalar(select(AuditLog).where(AuditLog.action == "auth.staff_login")) is not None
    with pytest.raises(DBAPIError, match="append-only"):
        db.execute(text("UPDATE audit_logs SET action = 'tampered'"))
    db.rollback()
    with pytest.raises(DBAPIError, match="append-only"):
        db.execute(text("DELETE FROM audit_logs"))
    db.rollback()


def test_audit_endpoint_requires_permission(client, seeded, db):
    make_staff(db, "reception", "desk@smashitup.in")
    desk = staff_token(client, "desk@smashitup.in", "Staff-Pass-2026!")
    assert client.get(f"{API}/admin/audit-logs", headers=auth(desk)).status_code == 403
    r = client.get(f"{API}/admin/audit-logs?action=auth.staff_login", headers=auth(staff_token(client)))
    assert r.status_code == 200 and r.json()["total"] >= 1


def test_security_headers_and_request_id(client, seeded):
    r = client.get(f"{API}/health", headers={"X-Request-ID": "req-12345678"})
    assert r.headers["x-request-id"] == "req-12345678"
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-frame-options"] == "DENY"


def test_btree_gist_extension_installed(db):
    assert db.scalar(text("SELECT 1 FROM pg_extension WHERE extname = 'btree_gist'")) == 1

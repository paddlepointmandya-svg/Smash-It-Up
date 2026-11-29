# CLAUDE.md — Smash It Up CourtOS

Court booking + facility operating system for **Smash It Up** (operated by **KVS Ventures**). Built by Mashnu AI.
Repo: `paddlepointmandya-svg/smash-it-up` (public — never commit secrets). Working branch: `feature/courtos-foundation`.

## Status (keep current)
- ✅ Phase 0 docs · ✅ Phase 1 foundation · ✅ Phase 2 booking engine · ✅ Phase 3 backend (payments core, QR)
- 🔨 Phase 3 frontend (customer QR booking + reception essentials) — see `frontend/README.md`
- ⏭ Phase 4: Razorpay adapter (test mode), POS, receipts PDF, cash drawer
- Roadmap: `docs/IMPLEMENTATION_ROADMAP.md` · Decisions: `docs/DECISION_LOG.md`

## Commands
```bash
# backend (Python 3.13, uv)                       # frontend (Node 22)
cd backend && uv sync --extra dev                  cd frontend && npm ci
.venv/bin/pytest -q            # needs Postgres    npm run dev            # :5173, proxies /api → :8000
.venv/bin/ruff check app tests alembic             npm run build && npx vitest run
.venv/bin/ruff format app tests                    npx playwright test    # API must run on :8000
.venv/bin/courtos migrate | seed --owner-email X | expire-holds | sync-rbac
.venv/bin/alembic revision --autogenerate -m "..." # then HAND-REVIEW (see gotchas)
make help                                          # all shortcuts; docker compose up -d --build
```
Tests use `TEST_DATABASE_URL` (default `postgresql+psycopg://courtos:courtos_local_dev@127.0.0.1:5432/courtos_test`);
the suite drops/recreates the `public` schema of that DB and migrates from empty — never point it at real data.

## Architecture rules
- **Modular monolith**: `backend/app/modules/<module>/{models,service,router,schemas}.py`. Routers hold no business rules.
- **Transactions**: services `flush`; the entrypoint (router / CLI / webhook) `commit`s. Exceptions that must persist
  state while raising (failed logins, OTP attempts, refresh-token reuse) commit explicitly — documented in place.
- FastAPI ≥0.121 runs `yield`-dependency cleanup **after** the response by default; we never commit in dependencies and
  `DbSession` uses `Depends(get_db, scope="function")`.
- Starlette 1.0: no decorator-style handlers/middleware — pass `exception_handlers=` / `middleware=` to `FastAPI(...)`.
- **No `from __future__ import annotations` in router/deps modules** (FastAPI resolves `Perm("...")` annotations).
- Any process entrypoint must `import app.models.all` before flushing (FK resolution across modules).
- Money: integer **paise** only. Time: `timestamptz` UTC in DB; business rules in facility tz (`Asia/Kolkata`) via
  `app.core.timeutil`; "now" only from `app.core.clock` (tests freeze it).
- Errors: raise `AppError` subclasses with stable `code`s (documented in `docs/API_SPECIFICATION.md`).

## Booking invariants (do not weaken)
1. `ex_bookings_court_no_overlap`: EXCLUDE (court_id =, time_range &&) WHERE status IN (held, confirmed, checked_in).
2. Every occupancy change locks the court row first (`facilities.lock_court`, `FOR NO KEY UPDATE`).
3. Holds are bookings (`status='held'`, `hold_expires_at`); expired holds count as free on read and are expired by the
   next overlapping writer or `sweep()`.
4. Bookings confirm only via verified provider events (signed webhooks) or an authorised counter payment.
5. Every transition writes `booking_status_history` + `audit_logs` in the same transaction (both append-only).

## Testing rules
- Real PostgreSQL only (constraints are the product). Concurrency tests use threads with separate sessions.
- Freeze time with `clock.freeze(...)`; after a big jump re-issue staff tokens (15-min access tokens expire).
- httpx2 TestClient keeps server- and client-set cookies separately: clear the jar before injecting a cookie.
- Don't report tests as passing unless they ran.

## Gotchas learned
- `%` inside `CheckConstraint` SQL is rendered as `%%` by SQLAlchemy+psycopg DDL → use `mod(a, b)`.
- Alembic autogenerate renders `ExcludeConstraint`, `Computed` and `postgresql_nulls_not_distinct`, but NOT sequences
  or triggers — add those by hand (see migrations 0001/0002) and run `alembic check` after.
- `btree_gist` is a trusted extension (works for the non-superuser DB owner, e.g. managed Postgres).

## Approval required (from the owner) before
Publishing/pushing (push currently blocked until the Claude GitHub App is installed), new remotes, deploys, paid
services, live payment keys, real customer notifications, production DB changes, destructive SQL, licence changes.
Dev uses mock payments + console notifier only.

## Docs
`docs/` — PRODUCT_REQUIREMENTS, SYSTEM_ARCHITECTURE, DATABASE_DESIGN, API_SPECIFICATION, USER_FLOWS, SECURITY_DESIGN,
TESTING_STRATEGY, CONNECTOR_AUDIT, DEPLOYMENT_GUIDE, IMPLEMENTATION_ROADMAP, DECISION_LOG. Update them with the code.

# CLAUDE.md — Smash It Up CourtOS

Court booking + facility operating system for **Smash It Up** (operated by **KVS Ventures**). Built by Mashnu AI.
Repo: `paddlepointmandya-svg/smash-it-up` (public — never commit secrets). Working branch: `feature/courtos-foundation`.

## Status (keep current)
- ✅ Phase 0 docs · ✅ Phase 1 foundation · ✅ Phase 2 booking engine · ✅ Phase 3 backend + frontend (QR booking,
  reception essentials) · ✅ independent review fixed (ADR-019..022; `tests/test_review_regressions.py`)
- ✅ Admin onboarding (Staff page, plain-language settings, price on/off safety) · ✅ Phase 5 inventory (ADR-024; `tests/test_inventory.py`):
  Shop (desk sales/returns), Stock (ledger), Equipment (register, damage/repair/restring history, rentals + deposits)
- ✅ Booking requests (ADR-025; `tests/test_booking_requests.py`): simple player page (time dropdown, Call/WhatsApp 8904534545) + desk Requests inbox → "Book it"
- ✅ Money (ADR-026; `tests/test_finance.py`): cash-basis reports, expenses (void, not delete), what's owed, nightly
  cash count with a snapshotted expectation, CSV export; `docker-entrypoint.sh` syncs RBAC so new permissions land
- ✅ My bookings by phone, no OTP (ADR-027; rate-limited via `booking_lookups`); OTP returns with online payment
- ✅ Pickleball (ADR-028; migration 0009): sport is per-court data, wording derived (`sportLabel`/`courtLabel`/
  `courtsLine`), court glyph draws per sport, paddles added beside rackets; badminton later = a setting, not a rename
- ✅ WhatsApp step 1 (ADR-029): desk sends confirmation/reminder/cancellation via `wa.me` with the text pre-written
  (`lib/messages.ts` — one source of words, so Cloud API templates can match it later). Free, no Meta account
- ✅ Public website (ADR-031; `frontend/src/site/`, `docs/website/`): cinematic home with code-built 3D, Play,
  Pricing (live), Tour walkthrough, Gallery, About, Visit, FAQ, policy drafts, English + ಕನ್ನಡ; owner items in
  `docs/website/PENDING.md`. Media rebuilds with `scripts/build_media.py`; small logos with `scripts/build_brand_icons.py`
- ✅ Premium 3D (ADR-032; `frontend/src/site/three/`, `site/ui/motion.tsx`): pinned scroll story (lamps strike → both
  courts → serve → net), device tiers decided before any GPU probe, adaptive resolution; Lenis, cursor, intro and
  word reveals on showcase pages only. Test the 3D in a headless browser with `?force3d=1`
- ⏭ Phase 4: Razorpay adapter (test mode), receipts PDF, cash drawer (reconciles against settled refunds)
- ✅ Pushed; PR #1. CodeRabbit: 12 findings fixed. Go-live path: Render free + Neon free (`render.yaml`, root `Dockerfile`, DEPLOYMENT_GUIDE §0); online self-booking off until Razorpay
- ✅ Live at **https://smashitup.in** (14 Dec): Render custom domain (+ `www` redirect); BigRock DNS `@` A `216.24.57.1`,
  `www` CNAME `smash-it-up.onrender.com`; `VITE_PUBLIC_ORIGIN` = `PUBLIC_BASE_URL` = `https://smashitup.in` (dashboard env,
  not in `render.yaml`). Owner must finish BigRock eKYC + email verification by 10 Mar 2027 or the domain is deactivated
- ✅ Permanent printed QR codes (ADR-030; migration 0010; `tests/test_qr_and_venue.py`): codes = court/facility slug
  (`/q/court-1`, `/q/court-2`, `/q/smash-it-up`), never rotated; `/directions` → Google Maps. Print files:
  `uv run scripts/build_qr_posters.py --out <folder>` (5 A4 posters + cut sheet + SVG/PNG). Never change a printed path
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

- **Lock order (ADR-019): court → booking → sale → payment → refund**; inventory (ADR-024): product rows (by id) →
  rental asset → rental → sale → payment → refund, never touching courts/bookings. `stock_movements` and
  `asset_events` are append-only (triggers). Use `workflows.lock_booking` /
  `lock_sale_bookings` / `commerce.lock_sale_bookings_rows`; re-reads under a lock need `populate_existing`.
  Never lock a court after a booking (raise `concurrent_update`; webhooks retry it via `TRANSIENT_CODES`).

## Smash It Up business rules (owner-confirmed 2026-11-29; `app/seed_venue.py`, `tests/test_business_rules.py`)
Courts are **pickleball** (`courts.sport`; badminton planned — never hard-code a sport in copy).
Open 05:00–23:00 every day · bookings 60/90/120 min (minimum 1 h) · cancel ≥ 24 h before start → 60% refund, later
→ no refund but players may still cancel until the start · online reschedule closes at 24 h · ₹400/h flat (admin-editable).

## Booking invariants (do not weaken)
1. `ex_bookings_court_no_overlap`: EXCLUDE (court_id =, time_range &&) WHERE status IN (held, confirmed, checked_in).
2. Every occupancy change locks the court row first (`facilities.lock_court`, `FOR NO KEY UPDATE`).
3. Holds are bookings (`status='held'`, `hold_expires_at`); expired holds count as free on read and are expired by the
   next overlapping writer or `sweep()`.
4. Bookings confirm only via verified provider events (signed webhooks) or an authorised counter payment; a lapsed
   hold confirms only through `engine.reoccupy_after_payment` (court active, future start, no block, exclusion check).
5. Every transition writes `booking_status_history` + `audit_logs` in the same transaction (both append-only).
6. Counter (manual) refunds stay `pending` until settled at the desk; check-in checks the balance, not a status label.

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
- `SELECT … FOR UPDATE` does NOT refresh an object already in the session's identity map — add
  `.execution_options(populate_existing=True)` (all lock helpers do).
- Lock-race tests must use threads (`race()` in `test_review_regressions.py`): two sessions on one thread self-deadlock.
- Refresh tokens are `<session>.<generation>.<mac>` (MAC keyed by `JWT_SECRET`); rotating that secret signs everyone out.
- `dev_routes_enabled` / OTP echo only for `APP_ENV` development|test; staging is guarded like production (secrets).

## Approval required (from the owner) before
Publishing/pushing (approved for this repo), new remotes, deploys, paid
services, live payment keys, real customer notifications, production DB changes, destructive SQL, licence changes.
Dev uses mock payments + console notifier only.

## Docs
`docs/` — PRODUCT_REQUIREMENTS, SYSTEM_ARCHITECTURE, DATABASE_DESIGN, API_SPECIFICATION, USER_FLOWS, SECURITY_DESIGN,
TESTING_STRATEGY, CONNECTOR_AUDIT, DEPLOYMENT_GUIDE, IMPLEMENTATION_ROADMAP, DECISION_LOG. Update them with the code.

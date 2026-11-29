# Implementation Roadmap

Each phase ends with working functionality, passing tests, and updated docs. A phase is not "done" until its exit criteria have actually been executed and observed.

| Phase | Scope | Exit criteria | Status |
|---|---|---|---|
| **0 · Discovery** | Environment + connector audit, PRD, architecture, DB design, API contract, flows, ADRs | Docs in `docs/`, CLAUDE.md, decisions logged | ✅ 2026-11-29 |
| **1 · Foundation** | FastAPI app factory, settings, DB/session, Alembic, error model, request-ID/security-header middleware, staff auth (argon2 + JWT + rotating refresh), customer OTP (hashed, rate-limited), RBAC (roles/permissions/user_roles), append-only audit, CLI (`seed`, `create-owner`) | `pytest` green on real Postgres: auth, lockout, OTP limits, refresh rotation + reuse detection, RBAC denial, audit immutability, migrations from empty DB | ✅ 2026-11-29 |
| **2 · Booking engine** | Facilities, courts, operating hours, blocks, pricing rules, booking policy; availability; hold/confirm/expire/cancel/reschedule/check-in/out/no-show; live status; exclusion constraint + court lock | Concurrency tests (N threads → 1 winner), overlap/adjacency, maintenance, expiry, policy windows, pricing across peak boundary | ✅ 2026-11-29 |
| **3 · Customer + QR booking** | Commerce core (sale, items, payments, events, refunds), mock gateway with signed webhooks, late-payment handling, QR codes (facility/court, rotation, SVG/PNG), signed booking links; customer SPA (QR entry, slots, OTP, checkout, confirmation, My Bookings); reception essentials (live courts, walk-in, check-in, bookings, QR management) | E2E: scan → book → pay → confirmed → check-in, on a mobile viewport; walk-in in ≤ 4 steps | Backend ✅ (API E2E test) · Frontend 🔨 |
| **4 · Reception + POS + Razorpay** | Full reception dashboard, POS sales (products, fees), cash drawer sessions, Razorpay adapter (test mode), receipts (PDF), refunds UI | Razorpay test-mode E2E incl. webhook replay; drawer reconciliation | Planned |
| **5 · Inventory + Rentals** | Categories, products, suppliers, POs, stock ledger, low-stock alerts, valuation; tagged rental assets, deposits, late/damage fees | Ledger invariants; no double rental under concurrency | Planned |
| **6 · CRM + Memberships** | Customer 360, visit frequency, spend; plans, prepaid credits, off-peak packs, member pricing in the engine | Credit consumption is atomic with booking; expiry rules | Planned |
| **7 · Reports + Notifications** | Revenue, utilisation, peaks, cancellations, no-shows, reconciliation; CSV/PDF; Celery + Redis; WhatsApp/SMS/email adapters (templates, retries, logs); reminders; hold sweeper on beat | Report numbers reconcile with ledger fixtures; notifications idempotent | Planned |
| **8 · Hardening + launch** | Security review (ASVS L2 checklist), load test, backups + restore drill, observability, runbooks, production config, go-live checklist | Restore drill passes; p95 targets met; pen-test findings closed | Planned |
| **9 · Agent channel (proposed)** | CourtOS MCP server (availability, quote, hold, booking lookup) + WhatsApp booking agent — a reusable Mashnu AI component | Agent books a court end-to-end in staging | Proposed |

## Current sprint (Phases 1–3)
1. Backend foundation + tests.
2. Booking engine + concurrency tests.
3. Commerce core + mock payments + QR + customer/admin APIs.
4. Frontend: design system, customer booking flow, reception essentials.
5. Docker Compose + CI workflow (validated on a Docker host).
6. Verification: full test suite, browser E2E, independent review.

## Dependencies on the owner
| Needed for | Input |
|---|---|
| Go-live config | Real prices, hours, cancellation/refund policy, GST treatment, venue address |
| Phase 4 | Razorpay account + KYC (test keys first) |
| Phase 7 | Meta Business verification + WhatsApp templates; optional DLT registration for SMS; email domain |
| Every push | Claude GitHub App installed on the repo (push currently blocked) |
| Deploy | Hosting choice + approval (see DEPLOYMENT_GUIDE) |

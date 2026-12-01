# Implementation Roadmap

Each phase ends with working functionality, passing tests, and updated docs. A phase is not "done" until its exit criteria have actually been executed and observed.

| Phase | Scope | Exit criteria | Status |
|---|---|---|---|
| **0 · Discovery** | Environment + connector audit, PRD, architecture, DB design, API contract, flows, ADRs | Docs in `docs/`, CLAUDE.md, decisions logged | ✅ 2026-11-29 |
| **1 · Foundation** | FastAPI app factory, settings, DB/session, Alembic, error model, request-ID/security-header middleware, staff auth (argon2 + JWT + rotating refresh), customer OTP (hashed, rate-limited), RBAC (roles/permissions/user_roles), append-only audit, CLI (`seed`, `create-owner`) | `pytest` green on real Postgres: auth, lockout, OTP limits, refresh rotation + reuse detection, RBAC denial, audit immutability, migrations from empty DB | ✅ 2026-11-29 |
| **2 · Booking engine** | Facilities, courts, operating hours, blocks, pricing rules, booking policy; availability; hold/confirm/expire/cancel/reschedule/check-in/out/no-show; live status; exclusion constraint + court lock | Concurrency tests (N threads → 1 winner), overlap/adjacency, maintenance, expiry, policy windows, pricing across peak boundary | ✅ 2026-11-29 |
| **3 · Customer + QR booking** | Commerce core (sale, items, payments, events, refunds), mock gateway with signed webhooks, late-payment handling, QR codes (facility/court, rotation, SVG/PNG), signed booking links; customer SPA (QR entry, slots, OTP, checkout, confirmation, My Bookings); reception essentials (live courts, walk-in, check-in, bookings, QR management) | E2E: scan → book → pay → confirmed → check-in, on a mobile viewport; walk-in in ≤ 4 steps | ✅ 2026-11-29 (Playwright: mobile QR flow, reception walk-in, refund settlement; independent review: 1 critical + 7 major + 6 minor fixed, regression suite added) |
| **4 · Reception + POS + Razorpay** | Full reception dashboard, POS sales (products, fees), cash drawer sessions, Razorpay adapter (test mode), receipts (PDF), refunds UI | Razorpay test-mode E2E incl. webhook replay; drawer reconciliation | Planned |
| **5 · Inventory + Rentals** | Categories, products, suppliers, POs, stock ledger, low-stock alerts, valuation; tagged rental assets, deposits, late/damage fees | Ledger invariants; no double rental under concurrency | ✅ 2026-11-30 (products + stock ledger, desk sales/returns, equipment register with damage/repair/restring history, rentals with deposits; suppliers/POs deferred — ADR-024) |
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
6. Verification: full test suite, browser E2E, independent review. ✅ (118 API tests, 62 unit tests, 3 browser E2E; review findings fixed)
7. CodeRabbit PR review — waits on push access (Claude GitHub App).

## Dependencies on the owner
| Needed for | Input |
|---|---|
| Go-live config | Real prices, hours, cancellation/refund policy, GST treatment, venue address |
| Phase 4 | Razorpay account + KYC (test keys first) |
| Phase 7 | Meta Business verification + WhatsApp templates; optional DLT registration for SMS; email domain |
| Every push | Claude GitHub App installed on the repo (push currently blocked) |
| Deploy | Hosting choice + approval (see DEPLOYMENT_GUIDE) |

## Appendix — Phase 9 design sketch: CourtOS agent channel (MCP)
Goal: let Mashnu AI's WhatsApp and voice agents book courts conversationally using the **same** booking services
(no second booking path). Built with the mcp-builder guidance once the Phase 4 API is stable.

| Decision | Choice |
|---|---|
| Server | Python FastMCP inside the backend repo (`backend/app/agent_mcp/`), importing the existing services — one source of truth for rules |
| Transport | Streamable HTTP, stateless JSON, mounted at `/mcp` behind the same nginx/TLS |
| Auth | Per-agent API key → a service principal with a dedicated `agent` role (no refunds, no overrides); bookings created with `source='agent'` (already allowed by the schema) |
| Customer identity | Phone verified by the channel (WhatsApp sender ID is verified by Meta) or by OTP for voice; per-phone hold limits still apply |
| Payments | Agent never handles money: `courtos_create_payment_link` returns the hosted checkout URL |

Tools (prefix `courtos_`, all inputs validated by Pydantic, paginated outputs, actionable errors):
| Tool | Hints | Purpose |
|---|---|---|
| `courtos_get_venue` | readOnly, idempotent | name, address, courts, durations, policy summary |
| `courtos_check_availability` | readOnly, idempotent | date + duration (+ court) → bookable slots with prices |
| `courtos_hold_slot` | not readOnly, not idempotent (takes an idempotency key) | create a held booking for a verified phone |
| `courtos_create_payment_link` | not readOnly | checkout URL for a held booking |
| `courtos_get_booking` | readOnly | status by reference for the same phone |
| `courtos_cancel_booking` | destructive | cancel within policy (refund per policy) |
Evaluation: 10 read-only QA pairs per the mcp-builder evaluation guide (e.g. "cheapest 90-minute slot on Saturday morning").

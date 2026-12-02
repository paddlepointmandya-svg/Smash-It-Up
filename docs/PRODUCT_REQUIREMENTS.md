# Product Requirements — Smash It Up CourtOS

| | |
|---|---|
| Product | Smash It Up CourtOS — sports facility operating system |
| Business | Smash It Up, operated by **KVS Ventures** |
| Tagline | *Play Hard. Stay Active.* |
| Initial capacity | 1 venue · 2 pickleball courts (badminton planned) |
| Timezone / currency | Asia/Kolkata (IST) · INR (stored as integer paise) |
| Status | v0.1 — Phase 0 baseline (2026-11-29) |

## 1. Problem & goals

Court bookings today depend on calls, WhatsApp messages and memory. That causes double bookings, idle courts nobody can see, untracked cash and equipment, and no view of revenue.

**Goals**
1. **Zero double bookings**, enforced by the database rather than discipline.
2. **Self-serve booking in under 60 seconds** from a QR scan at the venue or a link.
3. **Reception books a walk-in in four taps or fewer**: court → time → customer → payment.
4. **One owner dashboard** for bookings, payments, inventory and revenue.
5. **Expansion without rewrites**: more courts, more sports, more venues.

> The Smash It Up logo already says *Pickleball · Badminton · Community*. The court model is sport-agnostic (`courts.sport`), so the two courts became pickleball in migration 0009 and adding badminton courts later is a data change, not a code change (ADR-028). Wording is derived from the data — never hard-coded — so no rename is needed again.

**Success metrics (first 90 days live)**
- 0 overlapping confirmed bookings (hard invariant).
- ≥ 50% of bookings self-served (online + QR).
- Median walk-in creation time under 30 s.
- 100% of payments reconciled daily (bookings ↔ payments ↔ cash drawer).
- Court utilisation visible per hour and per court.

## 2. Users & roles

| Persona | Context | Needs |
|---|---|---|
| **Walk-up player** | At the venue, phone in hand, scans the QR on the court | See if the court is free now, book and pay fast, show proof |
| **Planner player** | At home, books for later this week | Pick date/time/court, pay online, reminder, cancel or reschedule |
| **Reception** | Front desk, often busy | Live court status, walk-ins, check-ins, collect cash/UPI, rentals, POS |
| **Manager** | Runs operations | Schedules, maintenance blocks, pricing, staff, refunds, reports |
| **Owner / Super Admin** | KVS Ventures | Everything, plus settings and money visibility |
| **Inventory manager** | Stock room | Products, purchases, stock movements, rental assets |

Roles are enforced on the backend (see SECURITY_DESIGN.md §3).

## 3. Scope by phase

| Phase | Deliverable | Status |
|---|---|---|
| 0 | Discovery, connector audit, requirements, architecture | ✅ |
| 1 | Foundation: config, DB, migrations, staff auth, customer OTP, RBAC, audit log | Building |
| 2 | Courts, hours, pricing, maintenance, **booking engine** | Building |
| 3 | Customer + QR booking, mock payments, reception essentials | Building |
| 4 | Reception dashboard complete, Razorpay adapter, POS | Planned |
| 5 | Inventory + equipment rentals | Planned |
| 6 | CRM + memberships/packages | Planned |
| 7 | Reports, exports, notifications (WhatsApp/SMS/email), Celery | Planned |
| 8 | Security review, full test pass, deployment readiness | Planned |
| 9 | Agent channel: CourtOS MCP server + WhatsApp booking agent | Proposed |

**MVP (go-live candidate) = Phases 1–4**: a customer scans a QR and books and pays; reception runs the day; the owner sees bookings and money.

## 4. Functional requirements

Priorities: **P0** = must for go-live, **P1** = soon after, **P2** = later.

### A. Customer booking
| ID | Requirement | Pri | Phase |
|---|---|---|---|
| BK-01 | Browse availability by date (today + configurable window, default 14 days) | P0 | 2–3 |
| BK-02 | Durations configurable on a 30-minute grid (Smash It Up: 60/90/120 min — minimum 1 hour) | P0 | 2 |
| BK-03 | Price shown before booking; computed server-side from pricing rules (peak/off-peak, weekday/weekend, per court) | P0 | 2 |
| BK-04 | Phone verification by OTP before a slot is held | P0 | 1–3 |
| BK-05 | Slot **hold** (default 10 min) while paying; expires automatically | P0 | 2 |
| BK-06 | Online payment (mock now, Razorpay in Phase 4); booking confirmed only by verified server-side payment event | P0 | 3–4 |
| BK-07 | Confirmation page + digital receipt + booking QR for check-in | P0 | 3 |
| BK-08 | My Bookings: upcoming/past, cancel within policy | P0 | 3 |
| BK-09 | Self-reschedule to an equal-price slot within policy; other changes via reception | P1 | 3 |
| BK-10 | Max active holds per customer (default 2) to prevent slot squatting | P0 | 2 |

### B. QR booking
| ID | Requirement | Pri | Phase |
|---|---|---|---|
| QR-01 | Facility QR → booking page with court choice | P0 | 3 |
| QR-02 | Court 1 / Court 2 QR → booking page pre-filtered to that court | P0 | 3 |
| QR-03 | QR codes are **rotatable records** (reprint if a sticker is tampered with); scans counted | P0 | 3 |
| QR-04 | Booking QR (signed link) for check-in by reception | P0 | 3 |
| QR-05 | Same availability engine for QR, online and reception | P0 | 2 |
| QR-06 | Downloadable SVG/PNG for printing | P0 | 3 |

### C. Booking engine (highest priority)
| ID | Requirement | Pri |
|---|---|---|
| BE-01 | Never two blocking bookings (held/confirmed/checked-in) overlapping on one court — **PostgreSQL exclusion constraint** |
| BE-02 | Concurrent requests for the same slot: exactly one wins; others get `409 slot_unavailable` |
| BE-03 | Operating hours per court per weekday (multiple windows), validated server-side |
| BE-04 | Maintenance/closure blocks prevent bookings |
| BE-05 | Lifecycle: held → confirmed → checked_in → completed; plus cancelled, expired, no_show — full status history |
| BE-06 | Cancellation with policy-based refunds; staff override with permission |
| BE-07 | Rescheduling with conflict checks; price difference recorded on the sale |
| BE-08 | Late payment after hold expiry: confirm if the slot is still free, otherwise auto-refund |
| BE-09 | Live court status: available / booked / in play / maintenance / closed |
All P0.

### D. Reception dashboard
Live status of both courts · today's timeline · upcoming bookings · walk-in booking (≤ 4 steps) · customer search/create · check-in (scan or type reference) · check-out · no-show · collect payment (cash/UPI/card) · rentals and POS (Phase 4–5). **P0** for the booking parts (Phase 3), the rest in Phase 4–5.

### E. Inventory (Phase 5)
Categories, products (SKU, purchase/selling price, supplier), stock quantity derived from an **append-only stock-movement ledger** (purchase, sale, return, damage, adjustment, rental-out/in), low-stock alerts, damaged stock, valuation (weighted average cost). Every movement is recorded with actor and reason.

### F. Equipment rental (Phase 5)
Individually tagged assets (e.g. `RKT-007`), checkout tied to customer/booking, deposit, expected/actual return, late fee, damage fee, return condition. **No double rental of the same asset** (partial unique index on open rentals).

### G. POS & payments (Phase 3–4)
Single **sale** (order) model for bookings, products, rentals and memberships; methods cash/UPI/card/online; partial payments; refunds; receipts; provider adapters (mock, Razorpay); webhooks verified and idempotent; never trust frontend success; no raw card data.

### H. CRM (Phase 6)
Customer profile (phone E.164 unique, name, email, consents), booking/purchase/rental history, visit frequency, lifetime spend, notes, block flag.

### I. Memberships (Phase 6)
Monthly/quarterly/annual plans, prepaid session packs/credits, off-peak packages, member discounts; eligibility, expiry and credit consumption validated in the booking transaction.

### J. Reporting (Phase 7)
Daily/weekly/monthly revenue, utilisation (per court, per hour), court-wise revenue, peak hours, cancellations, no-shows, product sales, rental and membership income, inventory valuation, payment reconciliation (provider vs ledger vs cash). CSV + PDF export.

## 5. Business rules (all configurable in Admin → Settings; ✅ = confirmed by the owner 2026-11-29)

| Rule | Default | Where |
|---|---|---|
| Operating hours | ✅ 05:00–23:00 every day | `court_operating_hours` |
| Slot grid | 30 min | booking policy |
| Durations | ✅ minimum 1 hour: 60, 90, 120 min | booking policy |
| Hold time | 10 min | booking policy |
| Advance window | 14 days | booking policy |
| Lead time (online) | 0 min (any future slot start) | booking policy |
| Reception | may book the current in-progress slot | engine rule |
| Cancellation (customer and staff "policy" refunds) | ✅ ≥ 24 h before start → 60% refund; later → no refund. Players may still cancel online until the start (frees the court for resale). Online reschedules close at the 24 h cutoff. Unconfirmed holds cancel free | booking policy |
| Check-in window | opens 30 min before start | booking policy |
| No-show grace | 15 min after start | booking policy |
| Pricing (**placeholder — confirm**) | Off-peak ₹400/h (Mon–Fri 05:00–17:00); Peak ₹600/h (Mon–Fri 17:00–23:00, Sat–Sun all day) | `pricing_rules` |
| GST | 18%, prices GST-inclusive (configurable; confirm with accountant) | booking policy |

## 6. Non-functional requirements

| Area | Requirement |
|---|---|
| Correctness | Booking invariants enforced in the DB; money in integer paise; no floats |
| Performance | Availability p95 < 300 ms; booking create p95 < 500 ms at 50 req/s on a 2 vCPU host |
| Availability | 99.5% monthly for the booking site; reception keeps working on mobile data |
| Security | OWASP ASVS L2 targets; RBAC on every admin endpoint; audit log for every state change |
| Privacy | DPDP Act 2023: purpose limitation, marketing consent, data export/delete on request; masked phone numbers in public views |
| Mobile-first | Customer UI designed for 360–430 px first; Lighthouse mobile ≥ 90 performance / ≥ 95 accessibility |
| Accessibility | WCAG 2.1 AA: contrast, focus states, labelled controls, 44 px touch targets |
| Time | Stored UTC (`timestamptz`); displayed IST |
| Observability | Structured logs with request IDs; health/readiness endpoints |
| Portability | Docker Compose; any Linux VPS or PaaS; no vendor lock-in for core logic |

## 7. Assumptions & open questions (owner input needed)
1. Real prices, peak definitions and any member/student pricing.
2. Real operating hours; any closing days.
3. Cancellation and refund policy wording.
4. GST registration (GSTIN) and whether prices include GST.
5. Booking domain (e.g. `book.smashitup.in`) and venue address and coordinates.
6. Pickleball courts: timeline and count (the logo suggests yes).
7. Pay-at-venue for online bookings: allowed or prepaid only? (Default: prepaid only; reception supports pay-later for walk-ins.)

## 8. Out of scope (for now)
Native mobile apps (the web app is installable as a PWA later), tournaments and leagues, coaching schedules, multi-currency, marketplace payouts.

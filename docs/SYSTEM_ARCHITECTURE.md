# System Architecture — Smash It Up CourtOS

## 1. Shape: a modular monolith

One FastAPI application, one PostgreSQL database, a React SPA, and Redis/Celery added only when background work requires it (Phase 7). Modules own their tables and expose service functions; no module reads another module's tables directly except through those services, with simple joins for read models allowed.

```mermaid
flowchart LR
  subgraph Clients
    P["Player phone<br/>(QR scan / link)"]
    R["Reception tablet/PC"]
    O["Owner / Manager"]
  end
  subgraph Edge
    W["web: nginx<br/>React SPA + /api proxy + TLS"]
  end
  subgraph App["api: FastAPI (uvicorn workers)"]
    ID[identity]:::m
    CU[customers]:::m
    FA[facilities<br/>courts · hours · pricing · policy]:::m
    BK[bookings<br/>engine · availability · live]:::m
    CO[commerce<br/>sales · payments · refunds]:::m
    QR[qr]:::m
    AU[audit]:::m
    NO[notifications]:::m
  end
  DB[(PostgreSQL 16<br/>btree_gist)]
  RD[(Redis — Phase 7)]
  WK["worker + beat<br/>Celery — Phase 7"]
  PG["Payment provider<br/>mock → Razorpay"]
  MSG["WhatsApp / SMS / Email<br/>console → real (Phase 7)"]

  P & R & O --> W --> App
  App --> DB
  CO <-->|orders · signed webhooks| PG
  NO --> MSG
  WK --> DB
  WK --> RD
  App -.-> RD
  classDef m fill:#0B1F33,stroke:#C7F317,color:#F6F7F9
```

### Why not microservices?
Two courts and one venue produce tens of thousands of requests per day, not millions. A monolith keeps the transactional guarantees the booking engine depends on (booking + sale + payment + audit in **one** DB transaction). Module boundaries are drawn now, so a module can be extracted later if Mashnu turns the engine into a multi-tenant SaaS. See DECISION_LOG ADR-001.

## 2. Backend modules (`backend/app/modules/*`)

| Module | Owns | Key services |
|---|---|---|
| `identity` | users, roles, permissions, user_roles, auth_sessions, otp_challenges | staff login, OTP request/verify, session rotation, permission resolution |
| `customers` | customers | upsert by phone, search, profile, stats |
| `facilities` | facilities, courts, court_operating_hours, court_blocks, pricing_rules, business_settings | operating windows, pricing quotes, booking policy |
| `bookings` | bookings, booking_status_history, idempotency_records | availability, hold, confirm, cancel, reschedule, check-in/out, no-show, expiry sweep, live status |
| `commerce` | sales, sale_items, payments, payment_events, refunds | sale for booking, counter payments, online payment via provider adapter, webhook processing, refunds |
| `qr` | qr_codes | court/facility QR records, rotation, rendering (SVG/PNG), signed booking links |
| `audit` | audit_logs (append-only) | `record()` inside the caller's transaction |
| `notifications` | (Phase 7: notifications, notification_logs) | adapter interface; console adapter in dev |

Phase 4–6 add `pos`, `inventory`, `rentals` and `memberships` using the same pattern; they reuse `commerce` for money.

**Layering inside a module:** `router.py` (HTTP, auth deps, schemas) → `service.py` (use cases, transactions, rules) → `models.py` (SQLAlchemy). Routers never contain business rules. Use-case functions own the transaction (commit on success); helpers never commit.

## 3. The booking engine — correctness strategy

1. **Hard invariant in the database:**
   `EXCLUDE USING gist (court_id WITH =, time_range WITH &&) WHERE (status IN ('held','confirmed','checked_in'))`
   on `bookings`, where `time_range = tstzrange(start_at, end_at, '[)')` (a generated column). Adjacent slots (10:00–11:00 and 11:00–12:00) don't overlap; any true overlap is rejected by PostgreSQL even if application code has a bug.
2. **Per-court serialisation:** every write that changes court occupancy (create, reschedule, re-confirm, maintenance block) first takes `SELECT … FROM courts WHERE id = :id FOR NO KEY UPDATE`. That makes cross-table rules (maintenance blocks, operating hours, stale-hold expiry) race-free. The cost is negligible at this scale and it is per court, not global.
3. **Holds are bookings** with `status='held'` and `hold_expires_at`. Availability treats expired holds as free immediately (lazy expiry); a creator expires overlapping stale holds inside its own transaction before inserting; a sweeper (CLI now, Celery beat in Phase 7) tidies the rest.
4. **Payments confirm bookings only through verified provider events** (signed webhooks) or an authorised counter payment. The client's "success" page only polls. A hold that lapsed before its money arrived is re-validated (court active, start in the future, no block, exclusion constraint) or refunded.
4a. **One global lock order** — court → booking → sale → payment → refund — on every path (counter payments, webhooks, refunds, reschedules), with fresh re-reads under each lock; deadlock-free by construction (ADR-019).
5. **Idempotency keys** on booking creation and payment collection; unique `(provider, event_id)` for webhooks.

## 4. Request lifecycle

```mermaid
sequenceDiagram
  participant C as Customer
  participant W as SPA
  participant A as API
  participant D as Postgres
  participant G as Gateway (mock/Razorpay)
  C->>W: Scan Court 1 QR (/q/court-1)
  W->>A: GET /public/qr/court-1
  A-->>W: court_id, facility
  W->>A: GET /public/facilities/smash-it-up/availability?date&duration
  A->>D: windows, blocks, blocking bookings, pricing
  A-->>W: slots + prices
  C->>W: choose 18:00 × 60 min, verify phone (OTP)
  W->>A: POST /me/bookings (Idempotency-Key)
  A->>D: BEGIN; lock court; validate; expire stale holds; INSERT booking(held) + sale + payment; COMMIT
  A->>G: create order
  A-->>W: booking(held) + checkout
  C->>G: pay
  G->>A: POST /payments/webhooks/{provider} (signed)
  A->>D: BEGIN; verify; dedupe event; capture payment; sale paid; booking confirmed; audit; COMMIT
  W->>A: poll GET /me/bookings/{id}
  A-->>W: confirmed + booking QR
```

## 5. Frontend (`frontend/`)

React 19 + TypeScript + Vite + Tailwind CSS v4 + React Router + TanStack Query.

- **Customer app** (`/`, `/book`, `/book/:courtSlug`, `/q/:code`, `/directions`, `/checkout`, `/booking/:reference`, `/my-bookings`, `/contact`): mobile-first, dark sports-tech theme from the logo palette.
- **Admin app** (`/admin/*`): live courts, bookings, walk-in, check-in, customers, courts and maintenance, pricing, QR management, staff, settings. Built for tablet and desktop.
- **Design system** (`src/design-system`): tokens (lime `#C7F317`, electric blue, deep navy `#04294A`/`#07131C`, black, white) plus Button, Card, Badge, Input, Select, Dialog, Sheet, Tabs, Table, StatusPill, Toast, Skeleton, EmptyState.
- **Data:** a typed API client; TanStack Query; availability refetches every 15 s and on focus (live enough for two courts; SSE later — ADR-011).
- **Auth:** access token held in memory; refresh token in an httpOnly, SameSite=Strict cookie scoped to `/api/v1/auth`.

## 6. Deployment topology

```mermaid
flowchart TB
  Internet((Internet)) --> Caddy["web (nginx) :80/443"]
  Caddy -->|/| SPA[static SPA]
  Caddy -->|/api| API["api ×N (uvicorn)"]
  API --> PG[(postgres:16)]
  API -.-> REDIS[(redis:7)]
  WORKER["worker (Celery) — Phase 7"] --> PG
  BEAT["beat — Phase 7"] --> REDIS
  WORKER --> REDIS
  BACKUP["nightly pg_dump → off-site"] --> PG
```

Single small VPS (2 vCPU / 4 GB) in an Indian region is enough for years at this scale. See DEPLOYMENT_GUIDE.md.

## 7. Configuration & environments

`pydantic-settings` reads env vars (see `.env.example`). Environments: `development` and `test` (mock gateway routes, console notifier, OTP echo allowed); `staging` and `production` are *deployed*: startup refuses default/weak/shared secrets, OTP echo, insecure cookies and `DEBUG`, and the mock gateway routes do not exist (ADR-022). Production additionally refuses the mock payment provider, the console notifier and `ALLOWED_HOSTS=*`.

## 8. Cross-cutting

| Concern | Approach |
|---|---|
| Time | UTC `timestamptz` in DB; facility timezone (`Asia/Kolkata`) for business-day logic and display; app `Clock` abstraction for testability |
| Money | `BIGINT` paise; GST computed with integer arithmetic (round half up) |
| Errors | `{"error": {"code", "message", "details"}}` with stable machine codes |
| Logging | JSON lines with `request_id`, actor and route; no PII in logs beyond IDs |
| Audit | append-only `audit_logs` written in the same transaction as the change; UPDATE/DELETE blocked by trigger |
| Security headers | CSP (web), HSTS, nosniff, frame-ancestors none, strict referrer |

## 9. Reuse for the Mashnu AI platform

Each of these is client-agnostic by design and can be extracted into Mashnu packages:
- **Resource scheduling engine** (court = bookable resource; exclusion-constraint pattern, holds, policies): fits turfs, studios, meeting rooms, clinics.
- **Commerce core** (sale → items → payments → refunds; provider adapters; signed webhooks).
- **Notification adapters** (console/WhatsApp/SMS/email, template registry).
- **QR module** (rotatable codes, signed links).
- **Agent channel (Phase 9):** a CourtOS MCP server exposing `check_availability`, `quote`, `hold_slot`, `get_booking` over the same services, so Mashnu's WhatsApp and voice agents can book courts conversationally. This differentiates Mashnu from generic booking SaaS.

## 10. Scaling path
More courts or sports: data only. More venues: `facility_id` is already on every scoped table, and roles can be facility-scoped. More traffic: horizontal API replicas (stateless); the read path can move to a replica. Real-time: swap polling for SSE per facility channel. Background jobs: Celery workers scale independently.

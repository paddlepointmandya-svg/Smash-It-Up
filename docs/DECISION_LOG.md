# Decision Log (ADRs)

Format: context → decision → consequences. Newest last. Status: Accepted unless noted.

### ADR-001 — Modular monolith
**Context:** 1 venue, 2 courts; booking, sale, payment and audit must commit atomically. **Decision:** a single FastAPI app with strict module boundaries (`app/modules/*`), one Postgres. **Consequences:** simple ops and true transactions; modules can be extracted later for Mashnu SaaS. No microservices until a measured need exists.

### ADR-002 — Synchronous SQLAlchemy 2 + psycopg 3
**Context:** async adds complexity (async sessions, async tests, duplicated code for Celery). **Decision:** sync SQLAlchemy 2.0 with psycopg 3; FastAPI runs `def` endpoints in a threadpool. **Consequences:** one service layer reused by API, CLI and Celery; throughput is ample for this workload. Revisit only if profiling shows threadpool saturation.

### ADR-003 — Double-booking prevention: exclusion constraint + per-court lock
**Decision:** `EXCLUDE USING gist (court_id WITH =, time_range WITH &&) WHERE status IN (held, confirmed, checked_in)` plus `SELECT … FOR NO KEY UPDATE` on the court row for every occupancy change. **Consequences:** the DB guarantees the invariant even under bugs; the lock makes cross-table checks (blocks, hours, stale holds) race-free. Per-court serialisation is irrelevant at this scale.

### ADR-004 — Holds are bookings, not a separate table
**Decision:** `bookings.status = 'held'` + `hold_expires_at`. **Consequences:** a single constraint covers holds and confirmed bookings; no cross-table race between "hold" and "booking". Expired holds are treated as free on read and expired in-transaction by the next overlapping writer; a sweeper tidies the rest.

### ADR-005 — Maintenance as `court_blocks`, serialised by the court lock
**Decision:** a separate table (different lifecycle, no customer/price); booking and block writers both take the court lock. **Consequences:** correct without a unified occupancy table; blocks have their own no-overlap constraint.

### ADR-006 — Order-centric commerce core from day one
**Decision:** every payment belongs to a `sale`; bookings, products, rentals and memberships are `sale_items`. **Consequences:** POS (Phase 4) and memberships (Phase 6) plug in without migrating payments; one reconciliation model.

### ADR-007 — Money in integer paise; GST-inclusive pricing configurable
**Decision:** `BIGINT` paise everywhere; GST portion computed with integer round-half-up; `prices_include_gst` policy flag. **Consequences:** no float drift; tax display correct for receipts.

### ADR-008 — Separate principals: staff `users` vs `customers`
**Decision:** staff authenticate with a password and have RBAC roles; customers authenticate with phone OTP and can only access their own data. **Consequences:** smaller blast radius; customer tables stay CRM-shaped; the "Customer" role from the brief is a principal type with fixed scope.

### ADR-009 — Tokens: 15-min access JWT + rotating opaque refresh in an httpOnly cookie
**Decision:** HS256 JWT access tokens (`sid` claim checked against `auth_sessions` per request, so revocation is instant); refresh tokens hashed in the DB, rotated on use, reuse of a previous token revokes the session. Cookies are SameSite=Strict, path `/api/v1/auth`, plus a custom-header CSRF check. **Consequences:** XSS cannot read refresh tokens; logout and revocation are immediate.

### ADR-010 — Rate limits in Postgres (no Redis until Phase 7)
**Decision:** OTP and login limits use indexed counts on `otp_challenges` and `users`. **Consequences:** one fewer moving part; works across API replicas. Edge rate limiting (nginx/Cloudflare) is added at deploy.

### ADR-011 — Availability freshness by polling (15 s)
**Decision:** TanStack Query polling + refetch on focus; the server is authoritative at write time (409 on conflict). **Consequences:** simple and robust; SSE per facility can come later without API changes to booking.

### ADR-012 — QR codes: rotatable records for print, HMAC links for bookings *(print part superseded by ADR-030)*
**Decision:** printed QR codes (`/q/{code}`) are DB rows that can be rotated and counted; booking QR codes are stateless signed links (`/booking/{ref}?k=HMAC`). **Consequences:** a tampered or stolen sticker is fixed by rotation; booking links can't be guessed or enumerated.

### ADR-013 — `text` + CHECK constraints instead of PG enum types
**Consequences:** adding a status is a one-line migration; values are still validated by the DB.

### ADR-014 — Mock payment provider through the real webhook path
**Decision:** the dev "gateway" emits HMAC-signed webhooks that go through the same verification and idempotency code as Razorpay. **Consequences:** payment logic is tested end-to-end without credentials; the mock is disabled when `APP_ENV=production`.

### ADR-015 — Celery deferred to Phase 7
**Decision:** lazy hold expiry + a CLI/admin sweeper until notifications need a worker. **Consequences:** fewer services in Phases 1–6; no correctness depends on the sweeper.

### ADR-016 — Frontend stack and brand system
**Decision:** React 19 + TypeScript + Vite + Tailwind v4 + React Router + TanStack Query; a dark sports-tech theme with tokens sampled from the logo (lime `#C7F317`, navy `#04294A` / `#07131C`, blue `#0C72C9`, black, white); Barlow / Barlow Condensed type (self-hosted via Fontsource). **Consequences:** fast mobile loads; a consistent brand; no runtime dependency on Google Fonts.

### ADR-017 — Repository and delivery
**Context:** the owner designated `paddlepointmandya-svg/smash-it-up` (public, empty) on 2026-11-29; pushes from the Claude workspace are refused until the Claude GitHub App is installed. **Decision:** develop on `feature/courtos-foundation` with local commits; deliver a git bundle until push works; recommend making the repo private. **Consequences:** no work is lost; history is preserved for the first push.

### ADR-018 — Alembic migrations autogenerated, then hand-reviewed
**Decision:** models are the source; migrations add extensions, exclusion constraints, triggers and sequences by hand where autogenerate can't; tests always migrate an empty DB to head. **Consequences:** schema drift is caught in CI.

### ADR-019 — One global lock order: court → booking → sale → payment → refund
**Context:** the independent review found paths that locked sale → booking (webhooks, refunds) against others locking court → booking → sale (counter payments), plus identity-map rows that hid concurrent changes. **Decision:** every path acquires locks in that order; locked re-reads use `populate_existing`; a booking moved between the unlocked read and the lock fails with `409 concurrent_update` (webhooks retry 3×) instead of locking court-after-booking; the sweeper uses `SKIP LOCKED`. **Consequences:** deadlock-free by construction; a rare, honest retry instead of a silent wait.

### ADR-020 — Counter refunds are pending until settled; `refund_pending` is a payment status
**Context:** cash refunds were marked processed the instant a booking was cancelled — even by the customer online, with no cashier involved. **Decision:** manual-provider refunds start `pending`; reception settles them with method + reference; sales track `refund_pending_paise`; `refund_pending` heads the status precedence. Check-in decides on the balance (0 due), never on a status label. **Consequences:** the books match the drawer; customers are told to collect their refund at the desk; Phase 4's cash drawer reconciles against settled refunds.

### ADR-021 — Refresh tokens carry a verifiable generation
**Context:** reuse detection only recognised the immediately previous token, so a thief who refreshed twice kept the session. **Decision:** token = `<session>.<generation>.<HMAC(JWT_SECRET, session:generation)>`; any genuine superseded generation revokes the session; forgeries are rejected without side effects. **Consequences:** one extra integer column; all old-format cookies were invalidated once (users re-signed in).

### ADR-022 — Staging is a deployed environment
**Context:** dev conveniences (mock gateway, OTP echo, default secrets) were enabled everywhere except production, including a public staging/pilot. **Decision:** they exist only in `development`/`test`; staging gets the same secret/cookie/debug guard as production (production additionally requires real payment and notification providers). **Consequences:** a public demo needs Razorpay test mode (Phase 4) rather than the mock gateway.

### ADR-023 — Late cancellations allowed, with the late refund percentage
**Context:** the owner set the rule "cancel 24 h or more before → 60 % refund; later → nothing" (2026-11-29). **Decision:** customers may still cancel online after the cutoff, until the start, receiving `refund_percent_after_cutoff` (0 %); online reschedules still close at the cutoff; the API returns the refund a cancellation would produce *now* (`refund_if_cancelled_*`) so the UI never computes money. **Consequences:** a late cancellation frees the court for resale instead of becoming a no-show — revenue can only go up; the owner can switch it off (`late_cancellation_allowed`) in Settings.

### ADR-024 — Inventory: a stock ledger, an equipment register, and desk sales through the same sale/payment core
**Context:** the owner asked for stock, rentals and "how many rackets are in the store room and how many are damaged" (2026-11-30), managed the way an experienced court manager would. **Decision:**
- *Products* keep a cached `stock_qty` (CHECK ≥ 0 when tracked) and every change writes one append-only `stock_movements` row (`opening`/`purchase`/`sale`/`return`/`count`/`damaged`) with `balance_after`. Shelf counts record the difference, not a silent overwrite.
- *Counter sales* are `sales` with channel `pos` and `product` lines (`sale_items.product_id`), paid through the existing counter-payment path. Returns are negative `discount` lines plus a refund settled at the desk on the spot (needs `payments.refund`).
- *Equipment* (rackets, shoes, nets, machines) are tagged `rental_assets` (status `available`/`rented`/`damaged`/`in_repair`/`retired`, `for_rent` false for venue-only kit) with an append-only `asset_events` history (damage, repair, restring, retire, notes, costs). The usage count since the last repair/restring flags rackets due for service.
- *Rentals*: a partial UNIQUE index allows one open rental per asset. Deposits are held money, not revenue: on return, any unpaid fee and damage/late/lost charge is taken from the deposit first (recorded as a counter payment "From deposit") and the rest is handed back.
- Lock order extends ADR-019: product rows (by id) → rental asset → rental → sale → payment → refund. These flows never lock courts or bookings.

Reception sells, rents, takes equipment back and reports damage. Repairs, restringing, retiring and stock changes need `inventory.manage`.

**Not in this phase:** suppliers and purchase orders (receiving stock records the bill number and unit cost instead), weighted-average costing (last purchase cost is used), and the cash drawer (Phase 4). **Consequences:** stock and equipment are auditable to the unit; no oversell or double rental under concurrency (tested with threads).

### ADR-025 — Booking requests while online payment is off: request → call back → "Book it"
- **Why:** until Razorpay is live, players can't pay online. The player page must still feel smooth: pick a day, pick a free time from a dropdown, leave name + mobile (or just call / WhatsApp the desk). Staff confirm by phone; phone and offline orders are still booked through Walk-in.
- **A request never holds a court.** It is a row in `booking_requests` (`new` → `contacted` → `booked` | `declined`), so spam or no-shows can never block real bookings. The asked time must be free *when requested* (same availability engine as the booking page: hours, prices, blocks) and is re-checked by the booking engine when staff press **Book it**.
- **Book it** calls `workflows.staff_booking` (source `phone`, pay later) under the normal lock order (court → booking → …), in a savepoint per court; an "any court" request falls through to the next court if the first is taken. The request is locked `FOR UPDATE` first and marked `booked` with the booking id in the same transaction; `booked` requires a booking (CHECK).
- **Abuse limits** (public, unauthenticated): max 3 open and 6 per day per phone (serialised with an advisory lock on the phone), 10 per IP per hour → `429 too_many_requests`.
- **Contact:** the page uses the venue phone from Settings, falling back to 8904534545 (`DESK_PHONE`). Call = `tel:`, WhatsApp = `wa.me` with the chosen slot pre-filled.
- When `ONLINE_BOOKING_ENABLED` turns on, `/book` returns to the pay-online flow; requests stay available as an inbox for phone orders.

### ADR-026 — Money: cash-basis reporting, expenses, and a nightly cash count
- **Why:** payments already recorded turnover, but the owner could not see profit, what was still owed, or whether
  the drawer matched at night. Those three answers are what makes the system a business tool rather than a till.
- **Cash basis on purpose.** A payment counts on the day it was *captured*, a refund on the day it was *handed
  back* (pending counter refunds are money owed, not money gone), an expense on the day it was *paid*. What was
  *sold* is reported separately from sale lines, so accrual and cash can be compared rather than conflated.
- **Expenses are never deleted**, only voided with a reason: the trail is the point. Categories are fixed
  (rent, salary, electricity, water, internet, shuttles, equipment, maintenance, marketing, fees, other).
- **`expenses.from_drawer`**: cash leaves either the counter drawer or the owner's pocket, and only the former
  changes the nightly count. Without this the expected drawer total can go negative, which is nonsense.
- **Day close** (`day_closes`, one row per facility + business date): expected = opening float + cash captured −
  cash refunded − cash paid from the drawer, **snapshotted** at closing time so later edits can't rewrite history.
  A difference requires a note. Once a day is closed, a drawer-cash expense on that date is refused
  (`day_already_closed`) because it would silently contradict a count that has already been signed off.
  A wrong count is corrected with `recount` (needs `reports.view`), and the old figures stay in `audit_logs`.
- **Permissions:** `reports.view` (owner, manager) sees the Money page and the export; `expenses.manage` records
  and voids expenses; `cash.close` (also reception) counts the drawer. Reception never sees revenue.
- **Deploy:** `docker-entrypoint.sh` now runs `courtos sync-rbac` after `courtos migrate`, so new permissions reach
  existing roles even after `BOOTSTRAP_OWNER_PASSWORD` has been removed.
- Deferred: supplier bills and purchase orders, GST handling, per-staff cash shifts (one drawer today).

### ADR-027 — "My bookings" by phone number alone, no one-time code
- **Why:** while online payment is off there is nothing to authorise, so a code is pure friction: the player
  only wants to see the slot they asked for. The code comes back when money moves (Phase 4 pays through OTP).
- **The trade-off, stated plainly:** anyone who types a number sees that number's upcoming court times. We accept
  it for a two-court venue, and keep the blast radius small: upcoming slots only (no history), no name, no other
  customer data, and nothing that confirms *who* the number belongs to.
- **Enumeration is rate-limited** by `booking_lookups` (one row per attempt, recorded even when nothing is found,
  so a miss costs the prober the same as a hit): 12 per phone per hour, 40 per IP per hour → `429`.
- The phone travels in the **request body**, never the query string, so it stays out of logs and browser history.
- Signed-in "My bookings" (cancel, pay) is unchanged and returns automatically once `ONLINE_BOOKING_ENABLED` is on.

### ADR-028 — The sport is data, and the wording follows it
- **Why:** the two courts are pickleball now and badminton is planned alongside them. A find-and-replace would have
  to be undone the day badminton arrives, so nothing in the code names the sport.
- `courts.sport` already existed; migration 0009 flips the column default to `pickleball`, adds `paddle` to the
  rental-asset kinds (rackets stay, for the badminton courts to come) and relabels **this venue's** courts —
  scoped to `facility.slug = 'smash-it-up'` and only rows still marked `badminton`, so a badminton court added
  deliberately later is never touched. Court names lose the sport ("Badminton Court 1" → "Court 1").
- The front end derives everything: `sportLabel()`, `courtLabel()` (strips a leading sport from older names) and
  `courtsLine()` ("Two pickleball courts" only while every court shares one sport). `CourtGlyph` takes a `sport`
  and draws the right markings — pickleball's 2.13 m non-volley zone, or badminton's service lines.
- Each court's sport is editable in Admin → Courts, so adding badminton is a setting plus a court, not a release.
- Equipment vocabulary covers both: paddles and rackets are separate kinds, "due for service" replaces "due for
  restring", and the expense category reads "Balls and shuttles".

### ADR-029 — WhatsApp in two steps: one-tap from the desk now, Cloud API when it earns its cost
- **Why two steps:** the official WhatsApp Business (Cloud) API is free to *access* but charges per delivered
  template message — in India roughly ₹0.115 for a "utility" message such as a booking confirmation, and it needs
  Meta business verification, a phone number that is **not** on the normal WhatsApp app, and every message shape
  pre-approved as a template. None of that is needed to start talking to players today.
- **Step 1 (shipped, free):** the desk sends from the venue's own WhatsApp. `bookingMessage()` writes the text —
  confirmation, reminder, cancellation — and a `wa.me` link opens WhatsApp with it ready; staff press send.
  Buttons live on the booking drawer, the walk-in success screen and the Requests inbox. No account, no cost,
  no approval, and it works from the counter phone. The cost is a human tap.
- **Step 2 (not built):** a `WhatsAppCloudNotifier` behind the existing `Notifier` protocol
  (`notification_provider` setting), sending the same words as approved utility templates, driven by a
  transactional outbox so a failed send is retried and never lost. Prerequisites are the owner's, not ours:
  a spare number, Meta verification, approved templates and a payment method on the WhatsApp account.
- **The text lives in one place on purpose.** A Meta template has to match what is already sent word for word, so
  step 2 registers `bookingMessage()`'s output rather than inventing new copy.
- Unofficial libraries (whatsapp-web.js, Baileys) are rejected: they drive a personal account against WhatsApp's
  terms and risk the venue's number being banned — the number the whole business runs on.

### ADR-030 — Printed QR codes are permanent (supersedes the print part of ADR-012)
**Context:** the owner wants stickers printed once and never replaced. Rotation does not defend the real risk: a fake
sticker placed over ours points to the attacker's site, which rotating our code cannot stop; it only breaks our own
printed stickers. A court QR grants nothing beyond the public booking page, so it holds no secret.
**Decision:** each code is readable and derived from what it opens — the court slug (`/q/court-1`) or the facility
slug for the entrance (`/q/smash-it-up`), with `<venue>-<court>` and then a random code only on collision.
`ensure_default_codes` creates it once and never regenerates it, and because it comes from slugs, seeding a fresh
database recreates exactly the printed codes. Migration 0010 switches codes created before this decision in place
(same rows, so scan counts and booking links stay). The rotate endpoint, service and admin button are removed.
Security stays where it was: phone OTP, verified payments, signed booking links, the domain printed under each code,
tamper-evident stickers. The "Find us" sticker points at `/directions`, which hands over to Google Maps, so the map
link can change without reprinting. Codes render at error-correction level Q (25%) so a scuffed sticker still scans.
**Consequences:** a sticker works for the life of the domain, so the production domain must be fixed before printing
and kept for good (`smashitup.in`, 14 Dec). To retire a court, deactivate it; reprinting a code is never needed.
`rotated_from_id` stays in the schema as an unused legacy column (no schema change).


### ADR-031 — The public website is a layer over the booking app, not a second system
- **Same app, same data.** Home, Play, Pricing, Tour, Gallery, About, Visit, FAQ and the policy drafts are routes
  in the existing SPA (`frontend/src/site/`). They read only the public facility, court-status and availability
  endpoints, so prices, hours, durations and cancellation rules on the site always match the booking engine.
  Booking pages, URLs (`/book`, `/q/:code`, `/booking/:ref`) and the engine are unchanged.
- **Wording follows the real mode.** With `online_booking_enabled=false` every page says "request, we confirm,
  pay at the desk"; the online steps appear only when the venue turns online payment on.
- **3D without a framework.** One code-built scene (paddle with the real logo, pickleball with real holes) in plain
  three.js, loaded after `load` + idle; live only on computers and strong phones. Others get the same render as a
  still. React Three Fiber, Drei and GSAP were not needed for one scene and native sticky scroll.
- **Media honesty.** Only real venue photos and video, no people. Anything AI-made must be added with
  `origin: "ai"` and is labelled on screen; "360° tour" is used only once real panoramas exist.
- **Kannada on demand.** English is in the main bundle; Kannada text and the Noto Sans Kannada font load only when
  chosen. Booking pages stay English until the site's Kannada is reviewed.
- **Single-service hosting sends pre-compressed files.** The build writes `.br`/`.gz` next to each text asset and
  `app/web.py` serves them by `Accept-Encoding` (JS 501 KB → 132 KB). Media under `/media/` is cached for 7 days
  and keeps byte-range support for iPhone video. The CSP gains only `frame-src https://www.openstreetmap.org`.

### ADR-032 — Premium layer: a scroll-driven 3D arena on computers and capable phones
- **One pinned scene tells the visit.** The home hero is a 360vh section with a sticky full-screen canvas. Scrolling
  drives one camera: the paddle close-up → back down the court while the floodlights strike one after another →
  both courts → the serve over the net → down to the net, where the real "Through the net" footage takes over.
  Captions use live facts (the court count); the arena is stylised and code-built, not AI imagery and not a claim
  about the venue's fittings.
- **Tiers are decided before the GPU is touched.** `three/capability.ts` reads pointer type, cores and memory first;
  only a device that could get 3D pays for the WebGL probe, and software renderers get the still. Computers: four
  lamps, shadows, dust, up to 1.5× pixels. Phones (iOS, or ≥4 GB and ≥6 cores): one wider lamp per court, no
  shadows, and an overhead shot turned a quarter so both courts fit a tall screen. Frame time is watched and slow
  GPUs drop to as low as 0.85× pixels. Reduced motion and data saver always get the still.
- **Motion around it, on showcase pages only.** Lenis smooth scroll (computers only; stopped by dialogs and the
  intro), a custom cursor with magnetic buttons (fine pointers only), a first-visit intro tied to the 3D loading,
  word-by-word heading reveals and wiped-in media. Booking, QR and admin pages get none of it.
- **Dependencies:** Lenis only (6 KB gzipped, loaded on computers). No GSAP, no React Three Fiber, no
  post-processing: lamp glow and beams are sprites and an additive shader.
- **Weight kept down.** Logos are served at icon size (167 KB → 10–23 KB, `scripts/build_brand_icons.py`, originals
  kept), the KVS logo is lazy, and video posters load as their section approaches. Phone Lighthouse 72 → 74–78.

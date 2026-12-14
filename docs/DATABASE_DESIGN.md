# Database Design — PostgreSQL 16

## 1. Conventions

| Topic | Rule |
|---|---|
| Keys | `uuid` PKs (`gen_random_uuid()`); `bigint identity` for high-volume append-only logs (audit, status history) |
| Time | `timestamptz` stored in UTC; facility `timezone` drives business-day logic; `tstzrange` with `[)` bounds for intervals |
| Money | `bigint` **paise** (₹1 = 100). No floats or numerics for money. Column suffix `_paise` |
| Status/enums | `text` + `CHECK (col IN (...))` instead of PG enum types (cheaper migrations, ADR-013) |
| Audit columns | `created_at`, `updated_at` on mutable tables; who-did-what lives in `audit_logs` + status history |
| Deletes | Business records are never hard-deleted; deactivate (`is_active`) or cancel. Append-only tables block UPDATE/DELETE by trigger |
| Extensions | `btree_gist` (exclusion constraints mixing `=` and `&&`). `gen_random_uuid()` is core in PG 13+ |
| Naming | snake_case plural tables; `ix_`, `uq_`, `ck_`, `ex_`, `fk_` prefixes |

## 2. Entity relationships (Phases 1–3, implemented)

```mermaid
erDiagram
  facilities ||--o{ courts : has
  facilities ||--o{ business_settings : configures
  facilities ||--o{ pricing_rules : prices
  facilities ||--o{ qr_codes : prints
  courts ||--o{ court_operating_hours : opens
  courts ||--o{ court_blocks : blocked_by
  courts ||--o{ bookings : hosts
  courts ||--o{ qr_codes : labelled_by
  customers ||--o{ bookings : makes
  customers ||--o{ auth_sessions : "logs in (OTP)"
  users ||--o{ auth_sessions : "logs in (password)"
  users ||--o{ user_roles : holds
  roles ||--o{ user_roles : grants
  roles ||--o{ role_permissions : bundles
  permissions ||--o{ role_permissions : in
  bookings ||--o{ booking_status_history : tracks
  bookings }o--|| sales : "billed on"
  sales ||--o{ sale_items : contains
  sale_items }o--o| bookings : references
  sales ||--o{ payments : "paid by"
  payments ||--o{ refunds : "refunded by"
  customers ||--o{ sales : buys
```

## 3. Tables

### 3.1 Identity & access (Phase 1)

**facilities** — `id`, `slug` (unique, `^[a-z0-9-]+$`), `name`, `legal_name`, `timezone` (default `Asia/Kolkata`), `currency` (default `INR`), `phone`, `email`, `address_line1/2`, `city`, `state`, `postal_code`, `country`, `latitude`, `longitude`, `gstin`, `is_active`, timestamps.

**business_settings** — `id`, `facility_id` → facilities, `key`, `value jsonb`, `updated_by_user_id`, `updated_at`. `UNIQUE (facility_id, key)`. Values are validated by Pydantic models (e.g. `booking_policy`).

**users** (staff only) — `id`, `email` (unique on `lower(email)`), `phone_e164` (unique, nullable), `full_name`, `password_hash` (argon2id), `is_active`, `failed_login_count`, `locked_until`, `last_login_at`, `password_changed_at`, timestamps.

**roles** — `id`, `code` (unique: `owner`, `manager`, `reception`, `inventory_manager`), `name`, `description`, `is_system`.
**permissions** — `id`, `code` (unique, e.g. `bookings.create`), `description`.
**role_permissions** — PK `(role_id, permission_id)`.
**user_roles** — `id`, `user_id`, `role_id`, `facility_id` (NULL = all facilities). `UNIQUE NULLS NOT DISTINCT (user_id, role_id, facility_id)`.

**customers** — `id`, `phone_e164` (unique, required), `full_name`, `email`, `notes`, `is_blocked`, `marketing_opt_in`, `whatsapp_opt_in`, `source`, `last_seen_at`, timestamps. Customers are principals of their own kind (not `users`) — ADR-008.

**auth_sessions** — `id`, `principal_type` (`user`|`customer`), `user_id`, `customer_id` (exactly one set — CHECK), `refresh_token_hash` (unique, SHA-256 of the current token), `previous_token_hash`, `refresh_generation` (int ≥ 0; the token is `<session hex>.<generation>.<HMAC>` so any superseded generation is recognisable and revokes the session — ADR-021), `expires_at`, `absolute_expires_at`, `last_used_at`, `revoked_at`, `revoke_reason`, `ip`, `user_agent`, `created_at`.

**otp_challenges** — `id`, `phone_e164`, `purpose`, `code_hash` (HMAC-SHA256, never the code), `attempts`, `max_attempts`, `expires_at`, `consumed_at`, `ip`, `created_at`. Indexes on `(phone_e164, created_at)` and `(ip, created_at)` serve rate limits.

**audit_logs** (append-only) — `id bigint identity`, `occurred_at`, `actor_type` (`user`|`customer`|`system`|`provider`), `actor_id`, `action` (e.g. `booking.cancelled`), `entity_type`, `entity_id`, `facility_id`, `request_id`, `ip`, `user_agent`, `details jsonb`. Trigger `audit_logs_block_mutation` raises on UPDATE/DELETE.

### 3.2 Courts & policy (Phase 2)

**courts** — `id`, `facility_id`, `code` (`C1`), `slug` (`court-1`), `name`, `sport` (`pickleball` by default since 0009, `badminton`, …), `display_order`, `is_active`, `online_booking_enabled`, `description`, timestamps. `UNIQUE (facility_id, slug)`, `UNIQUE (facility_id, code)`.

**court_operating_hours** — `id`, `court_id`, `day_of_week` (0 = Monday … 6 = Sunday), `open_minute` (0–1439), `close_minute` (1–1440, > open). Multiple windows per day allowed; overlaps forbidden:
`EXCLUDE USING gist (court_id WITH =, day_of_week WITH =, int4range(open_minute, close_minute) WITH &&)`.

**court_blocks** (maintenance/closures) — `id`, `court_id`, `start_at`, `end_at`, `time_range` (generated), `reason` (`maintenance`|`closure`|`event`|`coaching`|`other`), `note`, `created_by_user_id`, `created_at`, `cancelled_at`, `cancelled_by_user_id`. No overlapping active blocks per court (exclusion where `cancelled_at IS NULL`).

**pricing_rules** — `id`, `facility_id`, `court_id` (NULL = all courts), `name` (“Peak”), `days_of_week smallint[]` (subset of 0–6, non-empty), `start_minute`, `end_minute`, `rate_per_hour_paise` (> 0), `priority`, `valid_from`, `valid_to`, `is_active`, timestamps.
Price = Σ over each grid segment of the best rule's rate × minutes / 60. Best rule = court-specific before facility-wide, then highest `priority`. A segment with no rule makes the slot unbookable (`no_price_configured`).

### 3.3 Bookings (Phase 2)

**bookings**
| Column | Notes |
|---|---|
| `id`, `facility_id`, `court_id` | |
| `reference` | unique, human-friendly `SIU-XXXXXX` (Crockford base32, no I/L/O/U) |
| `customer_id` / `guest_name` | customer optional for anonymous walk-ins |
| `source` | `online`, `qr`, `reception`, `phone`, `admin`, `agent` |
| `status` | `held`, `confirmed`, `checked_in`, `completed`, `cancelled`, `expired`, `no_show` |
| `payment_status` | `unpaid`, `pending`, `paid`, `partially_paid`, `refunded`, `partially_refunded`, `waived` (mirrors the sale) |
| `start_at`, `end_at`, `duration_minutes` | CHECK `end_at = start_at + duration` |
| `time_range` | `tstzrange(start_at, end_at, '[)')` **generated stored** |
| `hold_expires_at` | set while `held` |
| `price_paise`, `discount_paise`, `total_paise` | CHECK `total = price − discount ≥ 0` |
| `sale_id` | → sales |
| `qr_code_id` | QR that originated the booking (analytics) |
| lifecycle stamps | `confirmed_at`, `checked_in_at`, `checked_in_by_user_id`, `checked_out_at`, `cancelled_at`, `cancelled_by_type`, `cancelled_by_id`, `cancel_reason`, `no_show_at` |
| `reschedule_count`, `notes`, `customer_note`, `created_by_user_id`, timestamps | |

**The core invariant:**
```sql
ALTER TABLE bookings ADD CONSTRAINT ex_bookings_court_no_overlap
  EXCLUDE USING gist (court_id WITH =, time_range WITH &&)
  WHERE (status IN ('held', 'confirmed', 'checked_in'));
```
Indexes: `(court_id, start_at)`, `(facility_id, start_at)`, `(customer_id, start_at DESC)`, partial `(hold_expires_at) WHERE status = 'held'`.

**booking_status_history** — `id bigint identity`, `booking_id`, `from_status`, `to_status`, `changed_at`, `actor_type`, `actor_id`, `reason`.

**idempotency_records** — `id`, `scope` (principal + route), `key`, `request_hash`, `response_status`, `response_body jsonb`, `created_at`. `UNIQUE (scope, key)`. Pruned after 24 h.

### 3.4 Commerce (Phase 3 core; extended in Phase 4)

**sales** — `id`, `facility_id`, `number` (unique, `S-000123` from `sales_number_seq`), `customer_id`, `channel`, `status` (`open`|`paid`|`partially_paid`|`refund_pending`|`refunded`|`partially_refunded`|`void`), `subtotal_paise`, `discount_paise`, `tax_paise` (GST portion, informational when prices are inclusive), `total_paise`, `paid_paise` (captured), `refunded_paise` (returned), `refund_pending_paise` (promised back, not yet returned), `notes`, `created_by_user_id`, `voided_at`, timestamps.

CHECK `ck_sales_money`: all ≥ 0 and `refunded_paise + refund_pending_paise ≤ paid_paise`. Status precedence (recomputed on every money change): `void` → `refund_pending` → `paid` (kept money ≥ total) → `refunded` → `partially_refunded` → `partially_paid` → `open`. `bookings.payment_status` mirrors it (`refund_pending` included). Check-in never reads these labels; it requires balance 0.

**sale_items** — `id`, `sale_id`, `kind` (`court_booking`|`booking_adjustment`|`product`|`rental`|`membership`|`fee`|`discount`), `booking_id`, `product_id` (counter sales and returns), `description`, `quantity`, `unit_price_paise` (negative only for adjustment/discount), `line_total_paise`, `tax_rate_bps`, `tax_paise`, `created_at`.

**payments** — `id`, `sale_id`, `facility_id`, `provider` (`mock`|`razorpay`|`manual`), `method` (`online`|`cash`|`upi`|`card`|`bank_transfer`|`other`), `status` (`created`|`pending`|`captured`|`failed`|`cancelled`), `amount_paise` (> 0), `currency`, `provider_order_id` (unique), `provider_payment_id` (unique), `reference` (UTR/note), `idempotency_key` (unique), `failure_reason`, `captured_at`, `collected_by_user_id`, `metadata jsonb`, timestamps.

**payment_events** (provider webhooks, append-only) — `id`, `provider`, `event_id`, `event_type`, `payload jsonb`, `received_at`, `processed_at`, `processing_error`. `UNIQUE (provider, event_id)` gives idempotent processing.

**refunds** — `id`, `payment_id`, `sale_id`, `amount_paise` (> 0), `status` (`pending`|`processed`|`failed`), `reason`, `provider_refund_id` (unique), `method` (`provider` for gateway refunds; `cash`|`upi`|`card`|`bank_transfer`|`other` for settled counter refunds), `reference`, `processed_by_user_id`, `created_by_type`, `created_by_id`, `created_at`, `processed_at` (required when processed — CHECK). Σ refunds ≤ payment amount, enforced under a payment row lock. Counter (manual) refunds start `pending` and become `processed` only when reception settles them (ADR-020); gateway refunds follow the provider (`refund.processed` webhook).

### 3.5 QR (Phase 3)
**qr_codes** — `id`, `facility_id`, `court_id` (required iff `kind='court'`), `kind` (`facility`|`court`), `code` (unique, permanent and readable, used in `/q/{code}`: the court slug or the facility slug, ADR-030), `label`, `is_active`, `scan_count`, `last_scanned_at`, `rotated_from_id` (legacy, unused since ADR-030), `created_at`, `deactivated_at`. One active code per `(facility, kind, court)`.
Booking QR codes are **not stored**: they encode `/booking/{reference}?k={HMAC(booking_id)}` (ADR-012).

### 3.6 Inventory, equipment and rentals (Phase 5, migration 0005; ADR-024)
**products** — `id`, `facility_id`, `sku` (unique per facility, case-insensitive), `name`, `category` (`shuttles`|`equipment`|`accessories`|`drinks`|`snacks`|`other`), `price_paise` (GST-inclusive), `cost_paise` (last purchase cost), `gst_rate_bps`, `track_stock`, `stock_qty` (CHECK ≥ 0 when tracked), `reorder_level`, `is_active`, timestamps.

**stock_movements** (append-only, trigger) — `id`, `facility_id`, `product_id`, `kind` (`opening`|`purchase`|`sale`|`return`|`adjustment`|`count`|`damaged`), `quantity_delta` (≠ 0), `balance_after` (≥ 0), `unit_cost_paise`, `reason`, `sale_id`, `created_by_user_id`, `created_at`. Invariant: Σ `quantity_delta` = `products.stock_qty`, and the latest `balance_after` equals it. Both are written in one transaction under the product row lock.

**rental_assets** (the equipment register) — `id`, `facility_id`, `code` (tag, unique per facility, case-insensitive), `name`, `kind` (`racket`|`shoes`|`net`|`machine`|`other`), `rate_paise`, `deposit_paise`, `status` (`available`|`rented`|`damaged`|`in_repair`|`retired`; CHECK `rented` ⇒ `for_rent`), `for_rent`, `purchased_on`, `purchase_cost_paise`, `notes`, timestamps.

**asset_events** (append-only, trigger) — `id`, `facility_id`, `asset_id`, `kind` (`added`|`damaged`|`sent_for_repair`|`repaired`|`restrung`|`retired`|`lost`|`back_in_service`|`note`, …), `status_after`, `cost_paise`, `note`, `rental_id`, `created_by_user_id`, `created_at`.

**rentals** — `id`, `facility_id`, `asset_id`, `sale_id`, `customer_id`, `booking_id`, `renter_name`, `status` (`out`|`returned`|`lost`), `fee_paise`, `extra_charge_paise`, `deposit_paise`, `deposit_status` (`none`|`held`|`returned`|`kept`; CHECK `deposit_paise = 0` ⇔ `none`), `deposit_method`, `out_at`, `due_at`, `returned_at` (required once closed), `return_note`, `out_by_user_id`, `returned_by_user_id`, timestamps. Partial UNIQUE (`asset_id`) WHERE `status = 'out'`: one open rental per item.

### 3.7 Booking requests (migration 0006; ADR-025)
**booking_requests** — `id`, `facility_id`, `reference` (unique, `REQ-…`), `customer_id`, `name`, `phone_e164`, `court_id` (NULL = any court), `start_at`/`end_at`, `duration_minutes`, `quoted_price_paise`, `note`, `source` (`online`|`qr`), `status` (`new`|`contacted`|`booked`|`declined`), `staff_note`, `booking_id` (set when booked), `handled_by_user_id`, `handled_at`, `ip`. CHECKs: `end_at > start_at`; `status <> 'booked' OR booking_id IS NOT NULL`. Indexes on (facility, status, created) and (phone, created) for the inbox and the rate limits. A request never occupies a court; the exclusion constraint only ever sees the booking created by "Book it".

### 3.7b Booking lookups (migration 0008; ADR-027)
**booking_lookups** — `facility_id`, `phone_e164`, `ip`, `found`, `created_at`. One row per OTP-free "show me my bookings" attempt, written whether or not anything matched, so number-guessing is rate-limited rather than free. Indexed on (phone, created) and (ip, created). Holds no booking data.

### 3.8 Money out and the cash count (migration 0007; ADR-026)
**expenses** — `id`, `facility_id`, `spent_on` (business date), `category`, `method`, `amount_paise`, `payee`, `note`, `reference`, `from_drawer` (cash only: did it leave the counter drawer), `created_by_user_id`, `voided_at`/`voided_by_user_id`/`void_reason`. CHECKs: positive amount; a void carries a reason. Indexed on (facility, spent_on).

**day_closes** — one row per `(facility_id, business_date)` (UNIQUE): `opening_float_paise`, `expected_cash_paise` (snapshot at closing time), `counted_cash_paise`, `difference_paise`, `note`, `closed_by_user_id`, `closed_at`. CHECKs: non-negative amounts; `difference = counted − expected`; a non-zero difference must carry a note. Corrections go through `recount`, which rewrites the row and records the previous figures in `audit_logs`.

## 4. Planned tables (Phases 4–7)

| Phase | Tables | Key integrity rules |
|---|---|---|
| 4 POS | (reuses sales/sale_items/payments/refunds), `cash_drawer_sessions` | Drawer open/close with expected vs counted cash |
| 5+ Purchasing | `suppliers`, `purchase_orders`, `purchase_order_items` (products and stock ledger shipped in 0005) | Receiving a PO writes `purchase` movements; weighted average cost |
| 6 Memberships | `membership_plans`, `customer_memberships`, `membership_transactions` (credit ledger) | Credits = Σ ledger; consumption inside the booking transaction with row lock |
| 7 Notifications | `notifications` (intent), `notification_logs` (attempts, provider ids, status) | Idempotent per (event, channel, recipient) |

### Mapping from the brief's entity list
| Brief | Implemented as | Why |
|---|---|---|
| booking_holds | `bookings.status = 'held'` + `hold_expires_at` | One exclusion constraint covers holds and confirmed bookings (ADR-004) |
| booking_qr_references | `qr_codes` + stateless HMAC booking links | Rotatable printed codes; no table needed for booking links |
| court_maintenance | `court_blocks` | Same concept, also covers closures and events |
| payment_transactions | `payment_events` | Raw provider events, idempotent |
| equipment_returns | columns on `equipment_rentals` (Phase 5) | One row per rental lifecycle; condition history in audit |
| notifications / notification_logs | Phase 7 as listed | — |

## 5. Concurrency & integrity

1. Exclusion constraint (`ex_bookings_court_no_overlap`) is the last line of defence; violation → `409 slot_unavailable`.
2. `FOR NO KEY UPDATE` lock on the court row serialises occupancy changes per court (bookings, reschedules, blocks, late re-confirmations).
3. **Global lock order (ADR-019): court row(s) → booking row(s) → sale → payment(s) → refund.** Every path follows it — counter payments, webhooks (`lock_sale_bookings`), refunds, settlement, reschedules (both courts, sorted). Rows re-read under a lock use `populate_existing` so an identity-map copy never hides a concurrent change. A booking moved between the unlocked read and the lock fails with `409 concurrent_update` instead of locking court-after-booking (webhooks retry it).
4. Booking and payment state transitions lock the target row (`FOR UPDATE`) and validate the transition table. A lapsed hold is confirmed after payment only via `reoccupy_after_payment`: court active, start in the future, no active block, other dead holds expired first, then the exclusion constraint decides.
5. The customer row is locked (`FOR NO KEY UPDATE`) before counting active holds, so the per-customer hold limit holds under concurrency across courts.
6. Owner removal/deactivation takes `pg_advisory_xact_lock` so two owners cannot demote each other at once.
7. The sweeper selects with `FOR UPDATE SKIP LOCKED`: it never queues behind (or deadlocks with) a live request working on the same rows.
8. Webhook processing: insert event `ON CONFLICT DO NOTHING`; if it already exists and was processed, return 200 without side effects.
9. READ COMMITTED isolation is sufficient given (2)–(6); every statement after the lock sees committed state.

## 6. Migrations
Alembic, one revision per milestone — `0001` (Phase 1 foundation), `0002` (Phases 2–3: booking engine, commerce, QR), `0003` (pending refunds + settlement, `refund_pending` statuses), `0004` (refresh-token generations) — autogenerated from models and **hand-reviewed** (extensions, exclusion constraints, triggers and sequences are verified by tests that run `alembic upgrade head` on an empty database). Production migrations run before the new API version starts; destructive changes require explicit approval and a backup.

# API Specification — v1

Base URL: `/api/v1` · JSON only · interactive schema at `/api/docs` (OpenAPI 3.1, generated from code — the source of truth for payload shapes).

## 1. Conventions

| Topic | Rule |
|---|---|
| Auth | `Authorization: Bearer <access JWT>`; refresh via httpOnly cookie (`siu_rt_staff` / `siu_rt_customer`, path `/api/v1/auth`) |
| CSRF | Cookie-based endpoints (`/auth/refresh`, `/auth/logout`) require header `X-Requested-With: courtos` + SameSite=Strict |
| Times | ISO-8601 with offset. Responses use the facility timezone (`+05:30`). Naive datetimes are rejected |
| Dates | `YYYY-MM-DD` interpreted in the facility timezone |
| Money | integers in paise, fields end with `_paise` |
| IDs | UUID strings; bookings also have `reference` (`SIU-XXXXXX`) |
| Idempotency | `Idempotency-Key` header (8–128 chars) on `POST /me/bookings`, `POST /admin/bookings`, `POST /admin/bookings/{id}/payments`. Same key + same body → same response; different body → `409 idempotency_conflict` |
| Pagination | `limit` (≤ 100, default 25) + `offset`; responses `{ "items": [...], "total": n }` |
| Errors | `{"error": {"code": "slot_unavailable", "message": "…", "details": {...}}}` |

### Error codes
| Area | Codes |
|---|---|
| Generic | `validation_error` 422 · `not_found` 404 · `unauthorized` 401 · `forbidden` 403 (details.missing_permissions) · `constraint_violation` 409 (a DB rule rejected the change; details.constraint only) · `concurrent_update` 409 (someone changed the same booking mid-request — retry) · `internal_error` 500 |
| Auth | `invalid_credentials` 401 (also returned while an account is locked — the lockout is never revealed) · `token_expired` / `token_invalid` / `session_invalid` 401 · `refresh_race` 401 (retry once) · `csrf_failed` 403 · `staff_only` / `customer_only` 403 · `otp_rate_limited` 429 (Retry-After) · `otp_invalid` 400 (details.attempts_remaining) · `otp_expired` 400 · `otp_locked` 429 · `invalid_phone` 422 · `customer_blocked` 403 · `weak_password` / `invalid_email` / `unknown_role` / `last_owner` / `self_deactivation` 422 · `privileged_role` / `global_account` / `facility_required` 403 · `email_taken` 409 |
| Booking rules | `invalid_duration` · `invalid_slot_alignment` · `outside_operating_hours` · `in_the_past` · `too_far_in_advance` · `court_unavailable` · `no_price_configured` (all 422) |
| Booking conflicts | `slot_unavailable` 409 (details.reason booked/blocked) · `hold_limit_reached` 409 · `hold_expired` 409 (also on a counter payment for a lapsed hold whose slot is gone — nothing is recorded) · `invalid_state_transition` 409 (e.g. check-out of a booking that is not checked in) · `change_window_closed` 409 · `price_change_requires_staff` 409 · `checkin_window_closed` 409 · `payment_required` 409 · `too_early_for_no_show` 409 · `reschedule_not_allowed` 403 |
| Venue | `block_conflicts_with_bookings` 409 (details.bookings) · `block_overlaps_block` 409 · `overlapping_hours` 422 · `court_exists` 409 · `qr_inactive` 404 |
| Money | `nothing_to_pay` 409 · `overpayment` 422 · `refund_not_found` 404 · `refund_not_settleable` 409 · `invalid_signature` 400 · webhook `detail`: `amount_mismatch` / `unknown_order` (event stored, 200); transient `concurrent_update` is retried internally (3×), never stored as a rejection |
| Inventory | `product_not_found` / `asset_not_found` / `rental_not_found` / `sale_not_found` 404 · `sku_taken` / `asset_code_taken` 409 · `insufficient_stock` 409 (details.in_stock) · `product_inactive` / `stock_not_tracked` / `stock_not_zero` 409 · `return_exceeds_sale` 409 (details.returnable) · `refund_method_required` 422 · `asset_unavailable` / `asset_not_for_rent` / `asset_rented` / `invalid_asset_transition` / `rental_closed` 409 · `deposit_method_required` 422 · `sale_void` 409 |
| Money | `day_already_closed` 409 · `day_not_closed` 404 · `expense_not_found` 404 · `expense_already_voided` 409 · `difference_needs_note` 422 |
| Booking requests | `request_not_found` 404 · `request_closed` 409 · `too_many_requests` 429 · `slot_unavailable` 409 |
| Idempotency | `idempotency_conflict` 409 · `request_in_progress` 409 |

## 2. Health
| Method | Path | Notes |
|---|---|---|
| GET | `/health` | liveness |
| GET | `/health/ready` | DB round-trip |

## 3. Auth
| Method | Path | Body → Response |
|---|---|---|
| POST | `/auth/otp/request` | `{phone}` → `{challenge_id, expires_in, resend_after, dev_code?}` (`dev_code` only when `OTP_DEV_ECHO=true` outside production) |
| POST | `/auth/otp/verify` | `{challenge_id, code, full_name?}` → `{access_token, expires_in, principal}` + customer refresh cookie |
| POST | `/auth/staff/login` | `{email, password}` → `{access_token, expires_in, principal}` + staff refresh cookie |
| POST | `/auth/refresh?audience=staff\|customer` | cookie → new access token, rotated cookie. Token = `<session>.<generation>.<mac>`; replaying **any** superseded generation revokes the session (`refresh_race` only for the immediately previous one within 30 s) |
| POST | `/auth/logout?audience=staff\|customer` | revokes session, clears cookie |
| GET | `/auth/me` | principal + roles + permissions |

## 4. Public (no auth)
| Method | Path | Notes |
|---|---|---|
| GET | `/public/facilities/{slug}` | name, address, maps link, courts, public policy (durations, window, hold minutes, `cancellation_cutoff_minutes`, `refund_percent_before_cutoff`, `refund_percent_after_cutoff`, `late_cancellation_allowed`) |
| GET | `/public/facilities/{slug}/availability?date=&duration_minutes=&court_id=` | per court: `slots[{start_at,end_at,available,reason,price_paise,labels}]` + `occupancy[{start_at,end_at,kind}]` (no PII) |
| GET | `/public/facilities/{slug}/court-status` | per court: `state` (`available`\|`in_use`\|`maintenance`\|`closed`), `until`, `next_free_at` |
| GET | `/public/qr/{code}` | resolves a printed QR → `{kind, facility_slug, court_id, court_slug}`; counts the scan |
| POST | `/public/facilities/{slug}/my-bookings` | `{phone}` → `{phone_masked, rows[]}`: this number's upcoming bookings and open requests. No auth (ADR-027); rate-limited 12/phone/hour and 40/IP/hour → 429. Returns no name or history |
| POST | `/public/facilities/{slug}/booking-requests` | `{name, phone, start_at, duration_minutes, court_id?, note?, source?}` → `{reference, start_at, end_at, duration_minutes, court_name, quoted_price_paise}` (201). Does not hold the court; 409 `slot_unavailable` if not free now; 429 `too_many_requests` |
| GET | `/public/bookings/{reference}?k=` | signed-link booking summary (masked phone) |
| GET | `/public/bookings/{reference}/qr.svg?k=` | booking QR image |

## 5. Customer (`principal_type = customer`)
| Method | Path | Notes |
|---|---|---|
| GET/PATCH | `/me` | profile (name, email, consents) |
| GET | `/me/bookings?scope=upcoming\|past\|all` | |
| POST | `/me/bookings` | `{court_id, start_at, duration_minutes, source: online\|qr, qr_code?, customer_note?}` → `{booking, payment: {id, provider, checkout}}` · creates hold + sale + online payment |
| GET | `/me/bookings/{id}` | includes `view_token`/`qr_url` once confirmed |
| POST | `/me/bookings/{id}/payments` | retry payment while the hold is valid |
| POST | `/me/bookings/{id}/cancel` | `{reason?}` → policy refund. Gateway payments refund automatically; counter (cash/UPI) payments leave a *pending* refund to collect at the front desk (`refund_pending_paise`) |
| POST | `/me/bookings/{id}/reschedule` | `{start_at, duration_minutes?, court_id?}` — equal price only, before the 24 h cutoff |

## 6. Payments
| Method | Path | Notes |
|---|---|---|
| POST | `/payments/webhooks/{provider}` | raw body + signature header (`X-Mock-Signature`; Razorpay: `X-Razorpay-Signature`). Idempotent |
| GET | `/dev/mock-gateway/orders/{order_id}` | **dev only** — mock checkout details |
| POST | `/dev/mock-gateway/orders/{order_id}/simulate` | **dev only** — `{outcome: success\|failure}`; emits a *signed* webhook through the real verification path |

## 7. Admin (staff; permission in brackets)
| Method | Path | Permission |
|---|---|---|
| GET | `/admin/live` | bookings.view |
| GET | `/admin/availability?date=&duration_minutes=` | bookings.view (staff rules: current slot bookable) |
| GET | `/admin/bookings?date=&court_id=&status=&q=&limit=&offset=` | bookings.view (`q` matches reference/name; phone digits only with customers.view; `customer_phone` is null without customers.view) |
| POST | `/admin/bookings` | bookings.create (+ payments.collect if paying now; + bookings.override for price override) |
| GET | `/admin/bookings/{id}` | bookings.view (includes status history, payments and refunds with `can_settle`) |
| POST | `/admin/bookings/{id}/check-in` | bookings.checkin — needs balance 0 (`payment_required` otherwise; bookings.override to waive) |
| POST | `/admin/check-in/scan` | bookings.checkin — `{payload}` = reference or booking URL |
| POST | `/admin/bookings/{id}/check-out` | bookings.checkin — only from `checked_in` |
| POST | `/admin/bookings/{id}/no-show` | bookings.checkin |
| POST | `/admin/bookings/{id}/cancel` | bookings.cancel (+ payments.refund when refunding) |
| POST | `/admin/bookings/{id}/reschedule` | bookings.update — `{start_at, duration_minutes?, court_id?, override?, price_override_paise?}`; keeps the agreed discount; a new agreed price needs bookings.override |
| POST | `/admin/bookings/{id}/payments` | payments.collect — `{method, amount_paise?, reference?}`; paying off a lapsed hold re-checks the slot (`hold_expired` if gone) |
| GET | `/admin/refunds?status=pending\|processed\|failed&limit=` | payments.collect → `{items: [refund + sale_number, booking_reference, customer_name]}` |
| POST | `/admin/refunds/{id}/settle` | payments.collect — `{method: cash\|upi\|card\|bank_transfer\|other, reference?}`: the desk handed a pending counter refund back |
| GET/POST | `/admin/customers`, GET/PATCH `/admin/customers/{id}` | customers.view / customers.manage |
| GET/POST | `/admin/courts`, PATCH `/admin/courts/{id}` | courts.manage (GET: bookings.view) |
| PUT | `/admin/courts/{id}/operating-hours` | courts.manage |
| GET/POST | `/admin/court-blocks`, POST `/admin/court-blocks/{id}/cancel` | courts.manage |
| GET/POST | `/admin/pricing-rules`, PATCH/DELETE `/admin/pricing-rules/{id}` | pricing.manage |
| GET/PUT | `/admin/settings/booking-policy` | settings.manage (GET: bookings.view) |
| GET | `/admin/qr-codes`, POST `/admin/qr-codes/ensure`, GET `/admin/qr-codes/{id}/image?format=svg\|png&scale=` (codes are permanent, ADR-030: no rotate) | qr.manage |
| GET/POST | `/admin/staff`, PATCH `/admin/staff/{id}`; GET `/admin/roles` | staff.manage (from a global role → global grants; from a venue role → grants at that venue only, and no edits to centrally managed accounts). Password changes sign the user out everywhere |
| GET/POST | `/admin/products?include_inactive=`, PATCH `/admin/products/{id}` | inventory.view / inventory.manage — POST takes `opening_qty` |
| POST | `/admin/products/{id}/receive` `{quantity, unit_cost_paise?, note?}` · `/count` `{counted, reason?}` · `/write-off` `{quantity, reason}` | inventory.manage — every change writes a stock movement |
| GET | `/admin/stock-movements?product_id=&limit=` | inventory.view |
| GET | `/admin/inventory/summary?day=` | inventory.view — today's shop/rental sales, low stock, stock value at cost, equipment counts by kind × status, damaged this month, repair cost this month, write-offs this month |
| GET/POST | `/admin/pos/sales?day=&unpaid=` | pos.sell (+ payments.collect when `payment_method` is set; `null` = pay later). Idempotency-Key supported |
| POST | `/admin/pos/sales/{id}/payments` | payments.collect |
| POST | `/admin/pos/sales/{id}/returns` `{lines, refund_method?, reason}` | pos.sell + payments.refund — restocks, reduces the bill, refunds what was paid on the spot |
| GET/POST | `/admin/rental-assets?include_retired=`, PATCH `/admin/rental-assets/{id}`, POST `/admin/rental-assets/bulk` `{prefix, start, count, …}` | rentals.manage / inventory.manage |
| POST | `/admin/rental-assets/{id}/actions` `{action: damaged\|sent_for_repair\|repaired\|restrung\|retired\|back_in_service\|note, note?, cost_paise?}`; GET `/admin/rental-assets/{id}/history` | rentals.manage (only `damaged`/`note` without inventory.manage) |
| GET/POST | `/admin/rentals?open_only=`, POST `/admin/rentals/{id}/return` `{condition: ok\|damaged\|lost, extra_charge_paise, note?, payment_method?}` | rentals.manage (+ payments.collect to take money). Charges come out of the deposit first |
| GET | `/admin/audit-logs?entity_type=&entity_id=` | audit.view |
| POST | `/admin/maintenance/expire-holds` | settings.manage (also a CLI command) |
| GET | `/admin/booking-requests?status=open\|new\|contacted\|booked\|declined` | [`bookings.view`] desk inbox, soonest first; open rows carry `slot_free` (is the asked time still free now) |
| GET | `/admin/booking-requests/count` | [`bookings.view`] `{new}` for the menu badge |
| POST | `/admin/booking-requests/{id}/mark` | [`bookings.create`] `{status: contacted\|declined, staff_note?}` |
| POST | `/admin/booking-requests/{id}/book` | [`bookings.create`] `{court_id?, payment_method?: cash\|upi\|card\|pay_later (default pay_later), payment_reference?}` → creates the confirmed booking (source `phone`); a paid method records the desk payment in the same transaction (needs `payments.collect`), returns the request with `booking_reference` |
| GET | `/admin/finance/summary?start&end` | [`reports.view`] money in by method, refunds out, expenses by category, what was sold by stream, net, owed to us, deposits held |
| GET | `/admin/finance/owed` | [`reports.view`] sales still short of their total (pay-later bookings, unpaid counter sales) |
| GET/POST | `/admin/finance/expenses` | [`reports.view`] / [`expenses.manage`] list or record money out; `from_drawer` (cash only) decides whether it affects the nightly count |
| POST | `/admin/finance/expenses/{id}/void` | [`expenses.manage`] cancel an entry with a reason; never deleted |
| GET | `/admin/finance/cash?day&opening_float_paise` | [`cash.close`] what the drawer should hold, and whether the day is closed |
| GET/POST | `/admin/finance/closes` | [`cash.close`] recent closes; record tonight's count (a difference needs a note) |
| POST | `/admin/finance/closes/{day}/recount` | [`reports.view`] correct a saved count; the old figures stay in the audit log |
| GET | `/admin/finance/export.csv?start&end` | [`reports.view`] every rupee in and out as one CSV for the accountant |

## 8. Key payloads

**Availability slot**
```json
{"start_at":"2026-11-30T18:00:00+05:30","end_at":"2026-11-30T19:00:00+05:30",
 "available":true,"reason":null,"price_paise":60000,"labels":["Peak"]}
```
`reason` ∈ `booked`, `held`, `blocked`, `past`, `too_far`, `no_price`, `court_unavailable`.

**Booking (customer view)**
```json
{"id":"…","reference":"SIU-7K4Q9M","status":"confirmed","payment_status":"paid","source":"qr",
 "court":{"id":"…","name":"Court 1","slug":"court-1","sport":"pickleball"},
 "start_at":"…","end_at":"…","duration_minutes":60,
 "total_paise":60000,"paid_paise":60000,"balance_paise":0,"refund_due_paise":0,"refund_pending_paise":0,
 "hold_expires_at":null,"view_url":"https://…/booking/SIU-7K4Q9M?k=…",
 "can_cancel":true,"change_deadline":"…","can_reschedule":true,
 "refund_if_cancelled_percent":60,"refund_if_cancelled_paise":36000}
```
`payment_status` ∈ `unpaid`, `pending` (online checkout open), `partially_paid`, `paid`, `refund_pending` (money promised back, not yet handed over / confirmed by the gateway), `refunded`, `partially_refunded`, `waived`. `paid_paise` is what the venue keeps once pending refunds settle; `balance_paise` is 0 on cancelled/expired/no-show bookings.

**Refund (admin)**
```json
{"id":"…","amount_paise":60000,"status":"pending","reason":"staff_cancellation: Rain","provider":"manual",
 "method":null,"reference":null,"created_at":"…","processed_at":null,"can_settle":true,
 "sale_id":"…","sale_number":"S-001042","booking_id":"…","booking_reference":"SIU-7K4Q9M","customer_name":"Kiran"}
```

**Mock webhook** (what Razorpay's adapter normalises to)
```json
{"id":"evt_…","type":"payment.captured","created_at":"…",
 "data":{"order_id":"order_…","payment_id":"pay_…","amount_paise":60000,"currency":"INR"}}
```
Signature: `X-Mock-Signature: hex(HMAC_SHA256(MOCK_WEBHOOK_SECRET, raw_body))`.

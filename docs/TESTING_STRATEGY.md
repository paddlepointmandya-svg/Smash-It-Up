# Testing Strategy

## 1. Principles
- **Real PostgreSQL, never SQLite.** Exclusion constraints, range types, `FOR UPDATE` and triggers are the product, so they are tested for real.
- **TDD for business-critical logic:** booking engine, pricing, payments, refunds, OTP/auth.
- **Deterministic time:** the app `Clock` is frozen in tests; no `sleep`-based timing.
- **Nothing is reported as passing unless it was executed.** CI output is the record.

## 2. Layers

| Layer | Tooling | What |
|---|---|---|
| Unit | pytest | money/GST maths, time-window maths, pricing segmentation, reference codes, policy validation |
| Integration (DB) | pytest + Postgres 16 (migrated to head per session, tables truncated per test) | services: booking transitions, constraints, RBAC resolution, audit immutability, webhook idempotency |
| Concurrency | pytest + threads, each with its own connection | N simultaneous holds for one slot → exactly 1 success; cross-court parallelism; walk-in vs online race; block vs booking race |
| API | FastAPI `TestClient` against the same DB | auth flows, permission denials (401/403), error codes, idempotency replay |
| Frontend unit | Vitest + Testing Library | formatting (₹, IST), slot grid state, form validation, API client error mapping |
| E2E | Playwright (Chrome for Testing) | mobile QR booking → pay → confirm; reception walk-in; check-in by reference; QR management |

## 3. Coverage map (from the brief)

| Brief requirement | Test(s) |
|---|---|
| Simultaneous Court 1 / Court 2 bookings | `test_booking_concurrency.py::test_parallel_same_slot_single_winner` (8 threads → 1), `::test_parallel_different_courts_both_win`, `::test_parallel_partially_overlapping_requests` |
| Overlapping bookings | `test_booking_engine.py::test_overlap_rejected_adjacent_and_other_court_allowed`, `::test_database_constraint_blocks_overlap_even_without_the_engine`, `test_booking_concurrency.py::test_exclusion_constraint_serialises_raw_concurrent_inserts` |
| Expired holds | `test_booking_engine.py::test_expired_hold_frees_the_slot_and_is_expired_by_next_writer`, `::test_sweeper_expires_and_finishes_sessions`, `::test_hold_limit_per_customer` |
| Payment failures / late payments | `test_payments.py::test_failed_payment_keeps_hold_and_retry_succeeds`, `::test_late_payment_reconfirms_when_slot_still_free`, `::test_late_payment_refunded_when_slot_taken`, `::test_amount_mismatch_never_confirms` |
| Cancellation | `test_business_rules.py` (≥ 24 h → 60%, exactly 24 h → 60%, 23.5 h → 0, same day → 0, after start → 409, staff "policy" mode, free hold cancel), `test_payments.py::test_customer_cancellation_policy`, `frontend/e2e/customer-cancel.spec.ts` (dialog shows the exact refund / "No refund") |
| Venue rules (owner-confirmed) | `test_business_rules.py` — 05:00–23:00 every day, minimum 1 hour, public policy values |
| Maintenance blocking | `test_booking_engine.py::test_maintenance_block_prevents_bookings_and_detects_conflicts`, `test_booking_concurrency.py::test_block_and_booking_race_never_both_succeed` |
| Walk-in bookings | `test_payments.py::test_reception_cannot_refund_but_manager_can` (walk-in cash), `::test_pay_later_then_collect_and_overpayment_guard` |
| QR bookings | `test_flow_smoke.py::test_qr_to_checkin_happy_path`, `test_qr_and_venue.py::test_qr_booking_records_source_and_code`, `::test_rotating_a_qr_code_disables_the_old_sticker` |
| Customer data isolation | `test_payments.py::test_customers_are_isolated`, `::test_public_booking_view_requires_signed_link` |
| Role permissions | `test_rbac.py` (matrix, manager can't grant owner, last owner), `test_payments.py::test_reception_cannot_refund_but_manager_can`, `test_qr_and_venue.py::test_policy_update_owner_only` |
| Invalid webhooks | `test_payments.py::test_unsigned_or_tampered_webhook_rejected`, `::test_duplicate_webhook_is_idempotent` |
| OTP rate limits | `test_auth.py::test_otp_request_rate_limited`, `::test_otp_verify_locks_after_max_attempts`, `::test_otp_expires`, `::test_otp_code_is_single_use` |
| Unauthorized API requests | `test_rbac.py::test_admin_requires_a_token`, `::test_customer_token_rejected_on_admin`, `::test_reception_cannot_manage_staff` |
| Idempotency | `test_payments.py::test_idempotent_booking_creation` |
| Pricing | `test_pricing.py` (peak-boundary proration, weekend, priority/validity, court-specific, inactive rules) |
| Inventory / rentals / POS | Phase 4–5 test suites |
| Browser tests | `frontend/e2e/*.spec.ts` (customer QR → pay → check-in QR; reception walk-in → check-in; manager cancel with cash refund → desk settles; production nginx headers/CSP) |
| Independent review regressions | `test_review_regressions.py` — the reviewer's 21 probes rewritten to assert correct behaviour (+7 companion cases): lapsed holds never confirmed over blocks / past slots; refunds limited to the late payment; pending counter refunds + settlement; check-in by balance; concurrent hold limit and last-owner race (threads); multi-generation refresh-token reuse; forged tokens harmless; uniform lockout; staging guard; venue-scoped grants; phone masking; locked re-reads are fresh |

## 4. Running
```bash
make db-up         # local Postgres (or docker compose up db)
make test-api      # pytest -q (uses TEST_DATABASE_URL)
make test-web      # vitest run
make e2e           # boots api + web, runs Playwright
```

## 5. CI gates (GitHub Actions, once push works)
Lint (ruff) → type-check (tsc) → pytest with a Postgres 16 service container → vitest → build web → Playwright smoke against the composed stack. Merge to `main` requires green CI.

## 6. Test data
`app/seed.py` creates the canonical venue (2 courts, hours, pricing, policy, roles, QR codes). Tests use the same seed so fixtures and production setup never drift.

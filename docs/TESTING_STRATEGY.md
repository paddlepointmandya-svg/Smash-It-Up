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
| Simultaneous Court 1 / Court 2 bookings | `test_booking_concurrency.py::test_parallel_same_slot_single_winner`, `::test_parallel_different_courts_both_win` |
| Overlapping bookings | `test_booking_engine.py::test_overlap_rejected_adjacent_allowed`, DB-level `test_exclusion_constraint_direct_insert` |
| Expired holds | `::test_expired_hold_frees_slot`, `::test_sweeper_expires_holds` |
| Payment failures | `test_payments.py::test_failed_payment_keeps_hold`, `::test_late_payment_slot_taken_refunds` |
| Cancellation | `::test_customer_cancel_before_cutoff_refunds`, `::test_customer_cancel_after_cutoff_rejected` |
| Maintenance blocking | `::test_block_prevents_booking`, `::test_block_conflicts_with_existing_booking` |
| Walk-in bookings | `test_api_admin.py::test_walk_in_cash_confirmed` |
| QR bookings | `test_qr.py::test_resolve_court_qr_and_book_with_qr_source`, `::test_rotated_qr_inactive` |
| Customer data isolation | `test_api_customer.py::test_cannot_read_other_customer_booking` |
| Role permissions | `test_rbac.py::test_reception_cannot_refund`, `::test_owner_has_all_permissions` |
| Invalid webhooks | `test_payments.py::test_bad_signature_rejected`, `::test_duplicate_event_idempotent` |
| OTP rate limits | `test_auth.py::test_otp_request_rate_limited`, `::test_otp_verify_locks_after_attempts` |
| Unauthorized API requests | `test_rbac.py::test_admin_requires_staff_token`, `::test_customer_token_rejected_on_admin` |
| Inventory / rentals / POS | Phase 4–5 test suites |
| Browser tests | `frontend/e2e/*.spec.ts` |

## 4. Running
```bash
make db-up         # local Postgres (or docker compose up db)
make test-api      # pytest -q (uses TEST_DATABASE_URL)
make test-web      # vitest run
make e2e           # boots api + web, runs Playwright
```

## 5. CI gates (GitHub Actions, once push works)
Lint (ruff, eslint) → type-check (mypy on core modules, tsc) → pytest with a Postgres 16 service container → vitest → build web → Playwright smoke against the composed stack. Merge to `main` requires green CI.

## 6. Test data
`app/seed.py` creates the canonical venue (2 courts, hours, pricing, policy, roles, QR codes). Tests use the same seed so fixtures and production setup never drift.

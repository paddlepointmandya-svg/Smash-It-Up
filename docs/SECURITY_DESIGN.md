# Security Design

## 1. Threat model (STRIDE, condensed)

| Threat | Example | Control |
|---|---|---|
| Spoofing | Fake staff login; OTP brute force | argon2id passwords, lockout (5 fails → 15 min), OTP 6 digits / 5 attempts / 5-min TTL, per-phone and per-IP limits |
| Tampering | Client sends its own price; forged "payment success" | Price computed server-side; booking confirmed only by **signed** provider events; amount cross-checked |
| Repudiation | "I didn't refund that" | Append-only `audit_logs` (trigger blocks UPDATE/DELETE) with actor, IP, request ID |
| Information disclosure | Enumerating other people's bookings | Customers see only their own data; public booking view needs an HMAC token; phones masked in public views |
| Denial of service | Bots holding every slot | OTP required to hold; max 2 active holds per customer; 10-min hold TTL; edge rate limits |
| Elevation of privilege | Reception issuing refunds | Permission checks on every admin route; refunds require `payments.refund` (manager/owner); only owners grant owner/manager roles |
| QR phishing | Fake sticker over the real court QR | QR domain printed under the code; payment only via the official domain/gateway; tamper-evident stickers; rotate codes from admin |

## 2. Authentication
- **Staff:** email + password (argon2id, `argon2-cffi` defaults, auto-rehash). Constant-time dummy verify for unknown emails. Lockout fields on `users`.
- **Customers:** phone OTP. Codes are random 6 digits from `secrets`; stored as `HMAC-SHA256(OTP_SECRET, challenge_id:code)`; compared in constant time. Limits: 3 requests / 10 min / phone, 10 / 24 h / phone, 20 / h / IP, 30 s resend cooldown, 5 verify attempts.
- **Tokens:** access JWT HS256, 15 min, claims `sub`, `typ` (`user`|`customer`), `sid`, `iat`, `exp`, `iss`, `aud`; the session row is checked on each request (instant revocation). Refresh: 256-bit random, SHA-256 hashed at rest, rotated on use; presenting the previous token revokes the session (theft signal). Staff sessions 12 h sliding; customers 30 days sliding, 90 days absolute.
- **Cookies:** `HttpOnly; Secure (prod); SameSite=Strict; Path=/api/v1/auth`. CSRF: SameSite plus a required `X-Requested-With: courtos` header on cookie endpoints.

## 3. Authorisation (RBAC)

| Permission | Owner | Manager | Reception | Inventory |
|---|:-:|:-:|:-:|:-:|
| bookings.view / create / update / cancel / checkin | ✅ | ✅ | ✅ | view only |
| bookings.override (price override, unpaid check-in) | ✅ | ✅ | — | — |
| customers.view / manage | ✅ | ✅ | ✅ | — |
| payments.collect | ✅ | ✅ | ✅ | — |
| payments.refund | ✅ | ✅ | — | — |
| courts.manage · pricing.manage · qr.manage | ✅ | ✅ | — | — |
| settings.manage | ✅ | — | — | — |
| staff.manage | ✅ | ✅ (cannot grant owner/manager) | — | — |
| audit.view · reports.view | ✅ | ✅ | — | — |
| inventory.view / manage · rentals.manage (Phase 5) | ✅ | ✅ | view / rentals | ✅ |
| pos.sell (Phase 4) | ✅ | ✅ | ✅ | — |

Permissions live in code (`identity/permissions.py`) and are synced to the DB by `courtos sync-rbac` (run by `seed`). Checks happen in FastAPI dependencies on the server; the UI only hides what the server would refuse.

## 4. Data protection
- **PII:** phone, name, email. No card data ever (gateway handles it). Payment rows store provider IDs only.
- **Logs:** IDs not PII; phone numbers masked (`+91******3210`).
- **DPDP Act 2023 alignment:** explicit purpose (bookings), separate opt-ins for WhatsApp transactional and marketing messages, export/delete on request (Phase 6 tooling), retention policy (bookings and financial records kept as required for tax; OTP challenges pruned after 30 days).
- **Transport:** TLS everywhere in production (HSTS). DB not exposed publicly.
- **At rest:** managed disk encryption on the host/DB provider; nightly encrypted off-site backups.

## 5. Webhooks
Raw-body HMAC verification (`hmac.compare_digest`), reject unsigned or stale events, unique `(provider, event_id)` for idempotency, amount and currency cross-check against our payment row, processing in one transaction, 2xx only after commit. Unknown event types are stored and ignored.

## 6. Application hardening
- Pydantic validation on every input; strict UUID/date/datetime parsing; naive datetimes rejected.
- SQLAlchemy parameterised queries only.
- CORS allow-list from config; `TrustedHostMiddleware` in production.
- Security headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera allowed only for the check-in scanner), HSTS (prod), CSP at the web server.
- Production startup guard refuses: default/weak secrets, mock payment provider, OTP echo, insecure cookies, `DEBUG`.
- Dev-only routes (`/dev/*`) are not mounted in production.
- Dependencies pinned; `pip-audit` / `npm audit` in CI (Phase 8).

## 7. Secrets
`.env` (never committed; the repo is public) → secret manager on the host. Separate secrets per purpose: `JWT_SECRET`, `OTP_SECRET`, `LINK_SIGNING_SECRET`, `MOCK_WEBHOOK_SECRET`, provider keys. Rotation procedure documented in DEPLOYMENT_GUIDE.

## 8. Database
App role is non-superuser and owns only its schema; `btree_gist` is a trusted extension. Production grants: no `TRUNCATE`/`DELETE` on `audit_logs`, `payment_events`, `booking_status_history`. Backups: nightly `pg_dump` + WAL archiving when traffic grows; quarterly restore drill.

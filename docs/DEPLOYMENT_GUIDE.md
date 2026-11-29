# Deployment Guide

> Nothing has been deployed. Any deployment, paid service or live credential needs the owner's explicit approval.

## 1. Environments

| `APP_ENV` | Payments | OTP delivery | Notes |
|---|---|---|---|
| `development` | mock gateway (`/dev/mock-gateway/*` enabled) | console log (+ `OTP_DEV_ECHO`) | laptops / this workspace |
| `test` | mock | console | pytest |
| `staging` | mock now → Razorpay **test** keys (Phase 4) | console → WhatsApp/SMS sandbox (Phase 7) | internal pilot at the venue |
| `production` | Razorpay **live** (after approval) | real WhatsApp/SMS | **refuses to start** with mock payments, console OTP, OTP echo, weak or shared secrets, insecure cookies, `DEBUG`, or `ALLOWED_HOSTS=*` |

The production guard is deliberate: until the Phase 4 (Razorpay) and Phase 7 (notifications) adapters exist, run the
pilot as `staging` with staff-operated bookings (walk-ins, counter payments) and no public OTP sign-in.

## 2. Local development (no Docker)
```bash
# PostgreSQL 16 with contrib; create role + DBs
createuser -P courtos && createdb -O courtos courtos_dev && createdb -O courtos courtos_test
cd backend && uv sync --extra dev
export DATABASE_URL=postgresql+psycopg://courtos:<pw>@127.0.0.1:5432/courtos_dev OTP_DEV_ECHO=true
.venv/bin/courtos migrate && .venv/bin/courtos seed --owner-email owner@example.com
.venv/bin/uvicorn app.main:app --reload --port 8000
cd ../frontend && npm ci && npm run dev          # http://localhost:5173
```

## 3. Docker Compose (single host)
```bash
cp .env.example .env            # set POSTGRES_PASSWORD and all *_SECRET values
docker compose up -d --build    # db + api (auto-migrates) + web (nginx, SPA + /api proxy)
docker compose exec api courtos seed --owner-email owner@example.com
docker compose --profile jobs up -d   # optional: redis + minute sweeper (holds/sessions)
```
`docker compose config` is validated in this workspace; images have **not** been built here (no Docker daemon) —
the first build must run on a Docker host or in CI.

## 4. Production topology (recommended for 1 venue)
- One VPS, 2 vCPU / 4 GB, in an Indian region (low latency for Mysuru/Bengaluru users), Ubuntu LTS, Docker.
- TLS terminator in front of `web` (Caddy or Traefik with automatic Let's Encrypt), HSTS on.
- `web` (nginx) serves the SPA and proxies `/api/` to `api`; only 80/443 exposed. Postgres never public.
- Domain: e.g. `book.<domain>` → `PUBLIC_BASE_URL`, printed in court QR codes. **Decide the domain before printing QR
  stickers** — changing it later means reprinting (or keep the old domain redirecting).
- Managed alternatives (connectors already available, approval needed): **Render** (web services + Postgres),
  **Neon** (managed Postgres; supports `btree_gist`). Verify current pricing before choosing.

## 5. Production configuration checklist
- [ ] `APP_ENV=production`, `DEBUG=false`, `COOKIE_SECURE=true`, `OTP_DEV_ECHO=false`
- [ ] Unique ≥32-char `JWT_SECRET`, `OTP_SECRET`, `LINK_SIGNING_SECRET` (stored in the host's secret store)
- [ ] `ALLOWED_HOSTS=["book.<domain>"]`, `CORS_ORIGINS=["https://book.<domain>"]`, `PUBLIC_BASE_URL=https://book.<domain>`
- [ ] `FORWARDED_ALLOW_IPS` = the reverse proxy's network (not `*`) if the API is reachable from elsewhere
- [ ] Razorpay live keys + webhook secret (Phase 4, after approval); webhook URL registered
- [ ] WhatsApp/SMS provider configured (Phase 7, after approval)
- [ ] Owner account created with a strong password; staff accounts per person (no shared logins)
- [ ] Real prices, hours and policy set in admin; QR codes printed from Admin → QR

## 6. Migrations
Run automatically at API start (`RUN_MIGRATIONS=true`, single instance). With several API replicas set
`RUN_MIGRATIONS=false` and run `courtos migrate` once per release. Take a backup before any migration that drops or
rewrites data; destructive migrations need explicit approval.

## 7. Backups & restore
- Nightly `pg_dump -Fc` (cron/sidecar) → encrypted off-site object storage; keep 7 daily + 4 weekly + 6 monthly.
- Quarterly restore drill into a scratch DB; run `pytest` smoke against it.
- Grow into WAL archiving / PITR when volume justifies it.

## 8. Operations
- Health: `GET /api/v1/health` (liveness), `GET /api/v1/health/ready` (DB).
- Logs: JSON lines with `request_id`; ship to a log service of choice (optional).
- Sweeper: `courtos expire-holds` every minute (compose `sweeper` profile) until Celery beat (Phase 7).
- Secret rotation: rotate `JWT_SECRET` (logs everyone out), `OTP_SECRET` (in-flight OTPs fail), `LINK_SIGNING_SECRET`
  (old booking links stop working — avoid unless compromised).

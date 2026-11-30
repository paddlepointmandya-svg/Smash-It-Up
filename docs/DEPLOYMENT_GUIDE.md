# Deployment Guide

> Nothing has been deployed. Any deployment, paid service or live credential needs the owner's explicit approval.

## 0. Free hosting: Render (app) + Neon (database) — current go-live path

One container serves the API **and** the web app (root `Dockerfile`, `render.yaml`); data lives in Neon.
All accounts: **paddlepoint.mandya@gmail.com**. No card needed.

1. **Neon** (neon.com → sign up with Google) → New project `smash-it-up`, region *AWS Asia Pacific (Singapore)*,
   Postgres 16 → copy the connection string (`postgresql://…?sslmode=require`).
2. **Render** (render.com → sign up with GitHub as `paddlepointmandya-svg`) → **New → Blueprint** → repo
   `Smash-It-Up` → it reads `render.yaml` → fill `DATABASE_URL` (Neon string), `BOOTSTRAP_OWNER_EMAIL`,
   `BOOTSTRAP_OWNER_PASSWORD` (12+ chars) → **Apply**. First deploy ≈ 5–8 min; app at `https://smash-it-up.onrender.com`
   (or the name Render assigns). Migrations, venue seed and the owner account run automatically.
3. Sign in at `/admin` → **Settings → Venue details** (phone, address) → change the price under **Pricing** any time.
   Then delete `BOOTSTRAP_OWNER_PASSWORD` in Render → Environment.
4. **Keep it awake** (Render free sleeps after 15 min idle, ~1 min wake): UptimeRobot or cron-job.org (free) → HTTP
   check of `https://<app>.onrender.com/api/v1/health` every 5 min. This endpoint never touches the database, so Neon's
   free compute still scales to zero when the venue is quiet. One always-on service fits Render's 750 free hours/month.
5. Print the court QR codes from **Admin → QR codes** only after the final domain is set (they encode the URL).

Limits to know: Render free may restart the service at any time (requests retry fine; nothing is stored on disk);
Neon free = 1 GB storage and 100 compute-hours/month per project (ample for two courts; the in-process sweeper runs every
30 min). Online self-booking stays off (`ONLINE_BOOKING_ENABLED=false`) until Razorpay is connected — players see live
availability and "Call to book"; reception books and takes cash/UPI. Custom domain later: Render → Settings → Custom
Domains, then set `PUBLIC_BASE_URL` to it.

## 1. Environments

| `APP_ENV` | Payments | OTP delivery | Notes |
|---|---|---|---|
| `development` | mock gateway (`/dev/mock-gateway/*` enabled) | console log (+ `OTP_DEV_ECHO`) | laptops / this workspace |
| `test` | mock | console | pytest |
| `staging` | mock provider via **signed webhooks only** (no `/dev/*` gateway) → Razorpay **test** keys (Phase 4) | console → WhatsApp/SMS sandbox (Phase 7) | internal pilot at the venue; **refuses to start** with weak/shared secrets (incl. `MOCK_WEBHOOK_SECRET`), OTP echo, insecure cookies or `DEBUG` |
| `production` | Razorpay **live** (after approval) | real WhatsApp/SMS | everything staging refuses, plus mock payments, console OTP and `ALLOWED_HOSTS=*` |

Dev conveniences — the `/dev/mock-gateway` routes (they confirm bookings without money) and `OTP_DEV_ECHO` — exist only
in `development` and `test` (ADR-022). Until the Phase 4 (Razorpay) and Phase 7 (notifications) adapters exist, run the
pilot as `staging` with staff-operated bookings (walk-ins, counter payments) and no public OTP sign-in; staging needs
HTTPS because `COOKIE_SECURE=true` is enforced.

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
- [ ] Unique ≥32-char `JWT_SECRET`, `OTP_SECRET`, `LINK_SIGNING_SECRET` (stored in the host's secret store). Rotating
      `JWT_SECRET` also invalidates every refresh token (their MAC uses it): everyone signs in again
- [ ] `ALLOWED_HOSTS=["book.<domain>"]`, `CORS_ORIGINS=["https://book.<domain>"]`, `PUBLIC_BASE_URL=https://book.<domain>`
- [ ] `FORWARDED_ALLOW_IPS`: the image trusts only `127.0.0.1`; Compose sets the private Docker ranges (only the
      bundled nginx reaches the API and it overwrites `X-Forwarded-For` with `$remote_addr`). If you add a TLS proxy
      or load balancer in front, set nginx `real_ip_from` to that proxy only — never trust `X-Forwarded-For` from the
      internet (OTP per-IP limits depend on it). Never publish the API port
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
- Quarterly restore drill into a scratch DB, checked **read-only** (never run `pytest` there — the suite drops the
  schema): `pg_restore -d courtos_restore dump.pgc`, then `DATABASE_URL=…/courtos_restore alembic current` (must be head)
  and spot counts, e.g. `psql courtos_restore -c "select count(*), max(created_at) from bookings"` vs. production.
- Grow into WAL archiving / PITR when volume justifies it.

## 8. Operations
- Health: `GET /api/v1/health` (liveness), `GET /api/v1/health/ready` (DB).
- Logs: JSON lines with `request_id`; ship to a log service of choice (optional).
- Sweeper: `courtos expire-holds` every minute (compose `sweeper` profile) until Celery beat (Phase 7).
- Secret rotation: rotate `JWT_SECRET` (logs everyone out), `OTP_SECRET` (in-flight OTPs fail), `LINK_SIGNING_SECRET`
  (old booking links stop working — avoid unless compromised).

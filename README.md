# Smash It Up CourtOS

**Play Hard. Stay Active.** — the booking and operating system for Smash It Up, operated by KVS Ventures.

Customers scan a court QR code, pick a slot, verify their phone, pay and get a booking QR. Reception runs walk-ins,
check-ins and counter payments from a live court board. The owner sees bookings and money in one place.
Two pickleball courts today, badminton planned; any number of courts, sports and venues tomorrow.

| Layer | Stack |
|---|---|
| API | Python 3.13 · FastAPI · SQLAlchemy 2 · Alembic · PostgreSQL 16 (exclusion constraints) |
| Web | React 19 · TypeScript · Vite · Tailwind CSS v4 · React Router · TanStack Query |
| Ops | Docker Compose · GitHub Actions · Redis/Celery from Phase 7 |

## Quick start
```bash
cp .env.example .env          # set secrets
docker compose up -d --build
docker compose exec api courtos seed --owner-email you@example.com
open http://localhost:8080    # admin: /admin
```
Without Docker see `docs/DEPLOYMENT_GUIDE.md §2`. Developer guide for humans and AI agents: `CLAUDE.md`.

## What works today (Phases 0–3)
- Booking engine with database-enforced no-double-booking, holds, cancellations, reschedules, check-in/out, no-shows
- QR booking (facility + per-court rotatable codes), signed booking links + booking QR for check-in
- Customer phone OTP, staff login with roles (owner / manager / reception / inventory manager), audit trail
- Order-centric payments: mock gateway with signed webhooks (Razorpay adapter is Phase 4), counter payments, refunds
- Reception live court board, walk-ins, check-in scanner, QR management; mobile-first customer booking

## Docs
Requirements, architecture, database, API, flows, security, testing, connectors, deployment, roadmap and decisions
live in [`docs/`](docs/).

*Proprietary — © KVS Ventures. Built by Mashnu AI.*

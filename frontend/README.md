# CourtOS web: Smash It Up customer app and reception dashboard

This app has two halves:

- **The customer app** (mobile first). Players scan a court QR code, see live availability, verify their phone with an OTP, hold a slot and pay. They get a check-in QR and can add the booking to their calendar.
- **The reception dashboard.** It covers the live courts board, walk-ins in four steps, bookings, check-in (camera scan or a typed reference), QR codes, courts and blocks, pricing and settings.

It is built with React 19, TypeScript (strict), Vite, Tailwind CSS 4, TanStack Query 5, React Router 8 and lucide icons. There is no UI kit; the design system lives in `src/design-system`.

## Run it

You need Node 22 and the CourtOS API running on `:8000` (see `backend/`). For a dev API, run `OTP_DEV_ECHO=true` so the OTP code is shown on screen.

```bash
npm ci
npm run dev              # http://localhost:5173 — proxies /api to http://127.0.0.1:8000
npm run build            # tsc -b + vite build → dist/
npx vitest run           # unit tests (jsdom)
npx playwright test      # end-to-end: API on :8000 + dev server (started for you)
```

### Environment variables

| Variable | Used by | Default |
|---|---|---|
| `COURTOS_API` | Vite dev and preview proxy target | `http://127.0.0.1:8000` |
| `VITE_PUBLIC_ORIGIN` | Absolute `og:image` URL for WhatsApp and other link previews (build time) | empty |
| `E2E_BASE_URL` | Playwright target | `http://localhost:5173` |
| `PLAYWRIGHT_CHROME` | Chrome binary for Playwright | `/usr/bin/google-chrome` |

### End-to-end tests

The e2e tests use the system Chrome and never download browsers. They book real slots in the **dev** database, so never point them at production. The specs are:

- `customer-qr.spec.ts` (mobile 390×844): scan → slot → OTP → hold → mock pay → confirmation and QR.
- `reception.spec.ts` (desktop): desk login → live board → cash walk-in → check-in.
- `reception-refund.spec.ts` (desktop): a manager cancels a cash booking with a full refund. The refund shows as **pending** in the drawer and in the **Pending refunds** list, and is then marked refunded. This needs an API with counter-refund settlement (migration 0003 or later).
- `prod-smoke.spec.ts` (`--project=prod`): run this against the nginx container (`E2E_BASE_URL=http://localhost:8080`). It checks security and cache headers and the SPA fallback, and runs the built app under the CSP **read from `nginx.conf`**. Against the dev server it skips itself.

Screenshots are saved to `e2e/screenshots/`.

## Layout

```
src/
  customer/      Home, Book (slot picker), QR entry, Checkout (OTP), mock gateway, payment status,
                 confirmation, My bookings, Contact
  admin/         Login, layout and nav (permission-aware), Live, Walk-in, Bookings (+ drawer),
                 Check-in, QR codes, Courts and blocks, Pricing, Settings, shared actions (actions.tsx)
  design-system/ Button, Card, Pill and StatusPill, Dialog (native <dialog>), Toasts, Form fields,
                 OtpInput, court glyphs
  lib/           api (auth, refresh, errors), queries, format (paise, IST), slots, selection, ics, refunds
e2e/             Playwright specs + helpers
```

## How it talks to the API

- **Same origin.** In development the Vite proxy sends `/api` to the API; in production nginx does. The refresh cookie is `SameSite=Strict` and the CSP allows `connect-src 'self'` only.
- **Auth.** Access tokens are held in memory, one per audience (`staff`, `customer`). A refresh uses `POST /auth/refresh?audience=…` with the httpOnly cookie and `X-Requested-With: courtos`, which is sent on every call. A request is retried once on `token_expired`.
- **Idempotency.** There is one `Idempotency-Key` per user intent for customer holds, walk-ins and counter payments, so double taps and retries are safe.
- **Money and time.** Money is always integer **paise**, formatted `en-IN`/INR. Every time is shown in **Asia/Kolkata**, whatever the device's time zone.
- **Never trust the browser for payment.** The payment status page polls the booking until the API reports a final outcome, which comes from verified webhooks. That outcome is confirmed, a failure, or **expired**: if the hold lapsed before a late payment arrived, the page says so and that the payment is refunded.
- **Errors.** Every error code from `docs/API_SPECIFICATION.md` maps to plain-language copy in `src/lib/errors.ts`.

### Booking rules the UI follows

- Check-out is offered only for `checked_in` bookings. Check-in is offered for `confirmed` ones.
- Counter payments on a hold that has lapsed are refused (`hold_expired`). The desk is told to book again; nothing is recorded.
- **Counter refunds** (cash, UPI or card taken at reception) are created as `pending`. They still count as paid until a staff member with `payments.collect` hands the money back and clicks **Mark refunded** (`POST /admin/refunds/{id}/settle`). Pending refunds appear in the booking drawer and in the list at the top of **Bookings** (`GET /admin/refunds`). Online refunds are processed straight away.
- When a booking is rescheduled, it keeps its agreed discount. Staff with `bookings.override` can set a custom price.

## Docker

`Dockerfile` builds in `node:22-alpine` and serves from `nginx:1.27-alpine` on port 80, with a `/healthz` health check. `docker compose up -d --build` at the repo root runs it as the `web` service in front of `api`.

`nginx.conf` does the following:

- **SPA fallback.** Any client route loads `index.html`. A missing `/assets/*` file returns 404 rather than HTML, so stale tabs fail cleanly.
- **`/api/` proxy** to `api:8000`, using Docker DNS re-resolution. It *overwrites* `X-Forwarded-For` with the client address, because the API rate-limits OTPs per IP.
- **Caching.** Hashed assets are `immutable` for a year. `index.html` is `no-cache`. Error responses are never cached.
- **Compression.** gzip covers JS, CSS, JSON, SVG and the manifest.
- **Headers.**
  - A strict CSP with no inline or third-party scripts or styles; images are limited to `self`, `data:` and `blob:`.
  - `X-Frame-Options: DENY`, `nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`.
  - A Permissions-Policy that allows the camera only, for the scanner.
  - COOP `same-origin`.
- **Logs.** Access logs record paths without query strings or referers, because booking links carry a secret `?k=`.

In production, TLS terminates in front of this container (Caddy, a cloud load balancer or similar):

- Add HSTS there.
- If that proxy forwards the client IP, enable the commented `set_real_ip_from` block for the proxy's address only.

## Known gaps (next phases)

- **Razorpay (Phase 4).** The CSP will need `script-src https://checkout.razorpay.com` plus Razorpay frame and connect origins. COOP may need `same-origin-allow-popups`. Development uses the mock gateway (`/pay/mock/…`) only.
- **Phase 4–7 modules have no screens yet.** That covers POS, receipts (PDF), the cash drawer, inventory, rentals, memberships, reports and notifications.
- **No offline or PWA caching.** The web manifest only enables "Add to Home Screen".

# Smash It Up website: progress

Start each session by reading this file, PENDING.md and IMPLEMENTATION_PLAN.md.

## Done

- **14 Dec, Phase 0:** audit and media inventory (PROJECT_AUDIT.md, ASSET_INVENTORY.md).
- **14 Dec, Phases 1 to 4, 6, 8 and 9, plus parts of 5 and 7:** the full public website on branch `feature/immersive-site`.
  - Night-court design system, English and ಕನ್ನಡ.
  - Cinematic home: 3D paddle with your logo and a lime ball, the "Through the net" scroll scene, experiences, a live tap-a-court picker, walkthrough and gallery teasers, visit details and a final call to action.
  - Pages: Play, Pricing (live prices), Tour (photo walkthrough with hotspots), Gallery (lightbox), About, Visit (map, directions, copy address), FAQ (structured data) and policy drafts.
  - Fixes: the home page no longer promises online payment while payment is at the desk; booking rules follow the real mode; map pin field in Admin → Settings.
  - SEO: titles, canonical links, link-preview image, LocalBusiness data, sitemap and robots. Compressed delivery (JavaScript 501 KB → 132 KB). Video served with byte ranges and caching.
  - Tests: 189 backend and 78 frontend tests pass; browser booking-request flow and Lighthouse checks done.
- **14 Dec, deployed:** PR #13 merged and live at https://smash-it-up.onrender.com (02:05 IST).
- **14 Dec, premium pass (branch `feature/premium-3d`, ADR-032), for laptops and phones:**
  - The home hero is now a scroll-driven 3D arena. Scrolling moves one camera through five beats:
    - the paddle close-up;
    - back down the court as the floodlights strike one by one;
    - both courts;
    - the serve over the net;
    - down to the net, where the real footage takes over.
  - Laptops get four lamps, shadows and dust. Capable phones get an overhead shot of both courts. Everyone else gets the still.
  - Around it: smooth scrolling, a custom cursor with magnetic buttons, a first-visit intro, word-by-word headings and wiped-in photos and videos. Booking pages are unchanged.
  - Lighter pages: icon-size logos, a lazy KVS logo, and video posters that load as their section approaches. Phone Lighthouse went from 72 to 74–78, with LCP 3.5–4.0 s.
- **14 Dec, premium pass live (PR #14, 08:45 IST)**, plus two short-window fixes: PR #15 (hero text below the header, 09:06) and PR #16 (still image below the header, 09:20). On the owner's laptop (Intel HD Graphics 4000) the 3D runs at about 58 fps on the "Two courts" shot.
- **14 Dec, custom domain live: https://smashitup.in** (about 15:00 IST).
  - Render: `smashitup.in` and `www.smashitup.in` added to the service; both verified, both certificates issued. `www` redirects to the bare domain. The `smash-it-up.onrender.com` address still works.
  - BigRock DNS (TTL 4 h): `@` A `216.24.57.1` and `www` CNAME `smash-it-up.onrender.com`. Nothing else in the zone was touched.
  - Render environment: `VITE_PUBLIC_ORIGIN` and `PUBLIC_BASE_URL` set to `https://smashitup.in`, then rebuilt and deployed (succeeded in 1 min 30 s). Canonical links, the link-preview image and the sitemap now use `https://smashitup.in`, and QR codes and booking links do too. `ALLOWED_HOSTS` and `CORS_ORIGINS` are unchanged while `APP_ENV=staging`.
  - BigRock's own DNS servers take a few hours to agree. Until they do, some visitors may briefly reach the old placeholder (127.0.0.1).
- **14 Dec, permanent printed QR codes (ADR-030, PR #18):**
  - The codes are readable and never change: `smashitup.in/q/court-1`, `/q/court-2` and `/q/smash-it-up` (both courts). Each opens the booking page directly, with the court already chosen. Migration 0010 switches the live codes in place, so scan counts are kept.
  - The rotate endpoint and the "Replace code" button are gone. Codes render at error-correction level Q, so a scuffed sticker still scans.
  - `/directions` (the "Find us" code) hands straight over to Google Maps at the owner's pin.
  - `scripts/build_qr_posters.py` writes the print files: five A4 posters, a cut-out sheet, and an SVG and PNG of each code. All five codes were decoded from the generated files.
- Higgsfield: 0 credits spent.

## Next

1. Merge PR #18 (it deploys, and migration 0010 runs on the live database). Then scan all five codes on a phone and print the stickers.
2. Your items (PENDING.md): BigRock domain verification by 10 March 2027, Higgsfield shots, storage.
3. Check the live site on a phone.
4. Compress API responses (availability is about 11 KB per duration, uncompressed). Apply it to `/api` only, never to video (byte ranges).
5. 360° viewer and admin tour editor once panoramas exist; admin media manager.
6. Server-rendered home hero (LCP under 2.5 s on slow 4G).

## Run locally

```bash
cd backend && uv sync --extra dev && .venv/bin/courtos migrate && .venv/bin/courtos seed
STATIC_DIR=../frontend/dist ONLINE_BOOKING_ENABLED=false .venv/bin/uvicorn app.main:app --port 8000
cd frontend && npm ci && npm run build      # or: npx vite (dev server on :5173, proxies /api)
.venv/bin/pytest            # backend (needs local PostgreSQL)
npx tsc -b && npx vitest run  # frontend
```

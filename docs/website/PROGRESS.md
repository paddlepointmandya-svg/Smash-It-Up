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
- Higgsfield: 0 credits spent.

## Next

1. Your approvals (PENDING.md): merge the premium pull request (it deploys), domain, Higgsfield shots, storage.
2. Check the 3D on your own laptop and phone: frame rate could not be measured here (no GPU in the build machine).
3. Compress API responses (availability is about 11 KB per duration, uncompressed). Apply it to `/api` only, never to video (byte ranges).
4. Before printing QR stickers: build ADR-030 (permanent printed codes). It is in the Project's decision log but not in the code: `main` still has QR rotation and no migration 0010.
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

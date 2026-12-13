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
- Nothing pushed, deployed or spent.

## Next

1. Your approvals (PENDING.md): push and pull request, deploy and domain, Higgsfield shots, storage.
2. Run the existing Playwright suites (`make e2e`) before merging.
3. 360° viewer and admin tour editor once panoramas exist; admin media manager.
4. Server-rendered home hero (LCP under 2.5 s on slow 4G).

## Run locally

```bash
cd backend && uv sync --extra dev && .venv/bin/courtos migrate && .venv/bin/courtos seed
STATIC_DIR=../frontend/dist ONLINE_BOOKING_ENABLED=false .venv/bin/uvicorn app.main:app --port 8000
cd frontend && npm ci && npm run build      # or: npx vite (dev server on :5173, proxies /api)
.venv/bin/pytest            # backend (needs local PostgreSQL)
npx tsc -b && npx vitest run  # frontend
```

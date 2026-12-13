# Smash It Up website: implementation plan and status

The public website is a new layer on top of the existing CourtOS app. The booking engine, database, two-court logic, QR codes and admin are unchanged. The site only reads the same public endpoints the booking pages already use.

## Status (14 Dec 2026)

| Phase | Status | What exists |
|---|---|---|
| 0 Audit | Done | PROJECT_AUDIT.md, ASSET_INVENTORY.md |
| 1 Design system | Done | Night-court tokens, Barlow Condensed display type, Kannada font, motion rules (reveal, marquee, beams, grain), shared section components |
| 2 Core website | Done | Home, Play, Pricing, Tour, Gallery, About, Visit (map, directions, copy address), FAQ, Privacy, Terms, Cancellation (drafts), English and ಕನ್ನಡ |
| 3 3D experience | Done | Paddle with the real logo and a lime pickleball, built in code. Live on computers and strong phones, a still render elsewhere. Sticky "Through the net" scroll scene, light beams, perspective court floor |
| 4 Media | Done for real media | 7 photos and 5 video loops from your files (no people). Higgsfield shot list is waiting for approval |
| 5 360° tour | Partial | Photo walkthrough with hotspots and stop-to-stop navigation. True 360° needs panoramas (TOUR_CAPTURE_GUIDE.md) |
| 6 Booking | Done | Live tap-a-court picker opens that court's booking page. "Book now" is always in the header. Copy follows the real booking mode (request and pay at desk today) |
| 7 Admin / CMS | Partial | Map pin field in Settings. Media, gallery, tour and content editing need a storage decision (PENDING.md) |
| 8 SEO and security | Done | Per-page titles, descriptions and canonicals; link-preview image; LocalBusiness and FAQ structured data; sitemap and robots; CSP review; compressed delivery |
| 9 QA | Done | Unit, API and browser-flow tests and Lighthouse (PRODUCTION_READINESS.md) |
| 10 Production | Ready to deploy after your approval | PRODUCTION_READINESS.md |

## Decisions

- **Plain three.js, not React Three Fiber or Drei.** There is one scene, so this skips about 50 KB of extra libraries. The 3D code loads separately, after the page has loaded and gone idle.
- **No GSAP.** Scroll scenes use native sticky positioning, one throttled scroll reader and CSS, so there is no extra JavaScript. GSAP can come later if a scene needs timelines.
- **Phones get the 3D as a still image with a CSS float.** In the lab this cut mobile main-thread blocking from 12.7 s to 0.34 s.
- **Kannada text and font download only for visitors who choose Kannada.** The booking pages stay in English for now.
- **Video is MP4 (H.264) only,** at 720p and 480p. Each loop crossfades into itself, is muted, pauses off screen and has a pause button.
- **Map:** an OpenStreetMap embed (no key, no tracking) that loads near the screen. "Get directions" opens Google Maps at your pin.

## Where to edit

| What | File |
|---|---|
| Business facts and placeholders | `frontend/src/site/content.ts` |
| English and Kannada wording | `frontend/src/site/copy.en.ts`, `copy.kn.ts` |
| Policy drafts | `frontend/src/site/policies.ts` (set `policiesApproved: true` after review) |
| Photo and video list, alt text, real or AI label | `frontend/src/site/media.ts` |
| Tour stops and hotspots | `frontend/src/site/pages/TourPage.tsx` (`STOPS`) |
| Re-encoding media | `scripts/build_media.py` |

Prices, opening hours, booking durations, the booking window and cancellation rules come **live from the booking system** (Admin → Pricing and Settings). The website never hard-codes them.

## Next phases

1. Higgsfield clips, if you approve (HIGGSFIELD_SHOTS.md).
2. 360° viewer and admin tour editor, once panoramas exist and storage is approved.
3. Admin media and gallery manager (same storage decision).
4. Kannada for the booking pages, after a native speaker reviews the site's Kannada.
5. Server-rendered home hero to bring the lab LCP under 2.5 s on slow 4G.

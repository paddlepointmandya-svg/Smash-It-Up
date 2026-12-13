# Smash It Up: Project Audit (Phase 0)

Date: 2026-12-14. Repo `paddlepointmandya-svg/Smash-It-Up`, `main` at `ee995fb`. No code changed, nothing pushed.

## Summary

- A working booking system already exists. The "immersive website" is a new public front end on top of it, not a rebuild.
- Baseline is healthy: 185 backend tests and 70 frontend tests pass; type check and production build pass. Playwright specs were not run.
- Live today: https://smash-it-up.onrender.com. `smashitup.in` and `smashitupmandya.com` do not load.
- The venue is pickleball only (signboard and all media). No smash room, packages or memberships.
- The live home page promises online payment, but the live booking mode is pay at the desk. Fix this first.

## Decisions from the interview

| Topic | Decision |
|---|---|
| Sell at launch | Court by the hour, paddle and ball rental |
| Domain and code | This GitHub app, on `smashitup.in` |
| People in media | Courts and gear only |
| Look | Night-court editorial |
| Language | English and Kannada |
| Media | Request camera originals, vector logo and new footage; design around current files meanwhile |
| Rental price | Provisional market figure until you confirm (see PENDING.md) |

## Architecture

```mermaid
flowchart LR
  P["Player phone"] --> W
  R["Reception and owner (admin)"] --> W
  W["Render free, Singapore<br/>one Docker container: React app + FastAPI"] --> D[("Neon PostgreSQL")]
```

- Frontend: React 19, TypeScript, Vite 8, Tailwind 4, React Router 8, TanStack Query.
- Backend: FastAPI, SQLAlchemy 2, PostgreSQL. Modules: bookings, booking_requests, commerce, customers, facilities, finance, identity, inventory, qr, audit, notifications, system.
- Admin: live courts, walk-in, requests, bookings, check-in, QR, courts, pricing, shop, equipment, stock, money, day close, staff, settings.

## Booking flow as live today

1. Player opens `/book`, or scans a court QR (`/q/{code}`).
2. Picks day, duration (1, 1.5 or 2 h), time (₹400 per hour, 5 am to 11 pm), then name and mobile.
3. The app stores a **request**. A request never holds a court.
4. Staff call or WhatsApp, then press **Book it**. The booking engine locks the court row, and a database exclusion constraint blocks overlaps.
5. Player pays at the desk.

An online mode (phone OTP, held slot, payment, signed webhook) sits behind `ONLINE_BOOKING_ENABLED`. It has only a mock payment provider; Razorpay is not built.

## Brief versus what exists

| Item | Today | Phase |
|---|---|---|
| Home | Logo, headline, live court status, how-it-works | 1, 3 |
| Experiences, Gallery, About | Missing | 1 |
| Packages | Nothing to sell; make it a Pricing page | 1 |
| Contact and map | Page exists; no address, no directions | 1 |
| FAQ, Privacy, Terms, Cancellation | Missing (some rules shown on Contact) | 1 |
| Kannada | Missing | 1 |
| Persistent Book Now | Header "Book" link and hero button only | 2 |
| QR, walk-in, check-in | Exists | keep |
| Cancel and reschedule | Online mode only; by phone today | 2 |
| Cinematic home, 3D | Missing | 3 |
| 360 tour | No panoramas in the media | 5 |
| Admin media and tour scenes | Missing | 6 |
| SEO | Title, description, Open Graph, robots.txt. No sitemap, canonical or LocalBusiness schema | 7 |

## Problems to fix early

1. **Wrong promise:** `HomePage.tsx` and the meta description in `index.html` say you pay from your phone.
2. **Contact page** says "Address coming soon". You can fill the address now in Admin → Settings.
3. **No map pin field:** the API accepts latitude and longitude, but the Settings form has no inputs for them, so "Get directions" cannot be set from the dashboard. Your link gives `12.5141592, 76.8805847` (a dropped pin, not a business listing).
4. **Contact rules** mention online cancellation and unpaid holds, which do not apply in request mode.
5. **Do not print QR stickers yet.** They encode the public base URL, and your domain is not connected.
6. **Physical signs:** the signboard appears to write "up" as ಅಫ್ (usual spelling ಅಪ್); the rules board reads "VUNUE GUIDLINES".

## Risks

| Risk | Action |
|---|---|
| Repo is public | Recommend private. Not changed without your approval |
| "My bookings" shows upcoming slots, references and amounts due to anyone who types that phone number (no name; rate limited). A deliberate choice (ADR-027) | Confirm you still want it |
| Video served from a free Render instance will be slow and use bandwidth | Keep clips under 3 MB, lazy load, put a free CDN in front |
| Free tiers sleep (Render, Neon) | Keep the health ping; test cold start on a phone |
| Video is at most 720p, much of it 832×464; soft on large screens | Get camera originals |
| All footage is landscape; phones are portrait | Shoot portrait clips |
| Project docs are stale (badminton, "push blocked") | Courts are pickleball; repo history shows merged pull requests |

## Do not rewrite

- `backend/app/modules/bookings/` (`service.py`, `workflows.py`, `availability.py`), `booking_requests/`, `commerce/`, the court lock in `facilities/`.
- `backend/alembic/versions/` (includes the no-overlap constraint). Add new migrations only.
- Logic in `BookPage.tsx`, `RequestBooking.tsx`, `QrEntryPage.tsx`, `CheckoutPage.tsx`. Restyle, do not replace.
- URLs `/q/:code`, `/book/:courtSlug`, `/booking/:reference` (QR codes and sent links depend on them).
- `frontend/src/admin/` and all existing tests.

## Performance baseline

- Main JS 446.8 kB (138.4 kB gzip), CSS 45.7 kB (8.6 kB gzip). Customer pages share one chunk; some admin pages are lazy.
- Live home page, one desktop Chrome run: TTFB 0.51 s, LCP 1.36 s, 15 requests, 580 KB. **Not** a mid-range Android measurement.

## Design direction: night-court editorial

The reference reel is a padel website concept by Visit Wave Studios: large headlines, cinematic court footage, a top-down court picker beside a booking panel. We take those principles, not its layout.

- **Signature idea:** "Tap a court": both courts drawn from above with live free/busy state, opening the booking for that court. It extends the court graphic and status API you already have.
- **Hero:** your through-the-net and paddle footage, with a still poster for fast first paint.
- **One light 3D piece:** a pickleball generated in code (no model file), lazy loaded, static image fallback, off for reduced motion.
- **Type and colour:** existing Barlow Condensed and brand tokens; a Kannada web font loaded only for Kannada.

## Plan (one phase per session)

1. Design system, content pages, the fixes above, English/Kannada.
2. Booking: tap-a-court, persistent Book Now, clearer request receipt, Playwright request and double-booking tests.
3. Cinematic home.
4. Media optimisation. Higgsfield only for real gaps; your paddle and net footage may cover the hero.
5. 360 tour once panoramas exist.
6. Admin media management.
7. SEO, security, QA, deployment and backup notes.

## GitHub and skills

- GitHub is connected. The account has push access; nothing was pushed.
- I need no skills from you. I will load frontend-design and design-system in Phase 1, and accessibility-review before launch.
- Not needed for this website: huggingface-gradio (ML demos), web-artifacts-builder (claude.ai pages), skill-creator, research-synthesis.
- mcp-builder fits later, for a WhatsApp or voice booking agent (roadmap Phase 9).
- Higgsfield tools are available here. No credits spent.

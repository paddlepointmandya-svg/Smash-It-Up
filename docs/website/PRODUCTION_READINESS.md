# Production readiness: website upgrade

The website went live from PR #13 (`main` `760908d`, 14 Dec). The premium 3D pass (PR #14) went live at 08:45 IST, and `smashitup.in` at about 15:00 IST. Permanent printed QR codes (ADR-030) are PR #18.

## Tests

| Check | Result |
|---|---|
| Backend (pytest, PostgreSQL 16) | All pass: 185 existing and 4 new (`tests/test_web.py`: video byte ranges, caching, CSP, compression) |
| Frontend unit and component (vitest) | 78 pass: 70 existing and 8 new (live facts, request-mode wording, court links, Kannada switch, policies, map pin) |
| Type check and production build | Pass |
| Browser flow (Chrome, phone size, real API) | Home → tap Court 1 → pick tomorrow → send request → "Request sent", stored as `new` in the database. No console errors and no CSP violations on any page |
| Existing Playwright suites | Not run. They need the seeded staff accounts and online-payment mode. Run them before launch with `make e2e` |

## Performance (Lighthouse 12, simulated mid-range phone on slow 4G, local server)

| Page | Score | FCP | LCP | TBT | CLS |
|---|---|---|---|---|---|
| Old home page | 67 | 3.4 s | 5.9 s | 220 ms | 0.05 |
| New home page | 72 | 2.8 s | 4.5 s | 340 ms | 0.03 |
| Home page, premium pass (3 runs) | 74–78 | 2.8 s | 3.5–4.0 s | 330–390 ms | 0.012 |
| Book page | 82 | 1.7 s | 3.1 s | 440 ms | 0 |

Accessibility 100, SEO 100, best practices 96 on the new home page.

The site now sends compressed files (Brotli). JavaScript drops from 501 KB to 132 KB, and the booking and QR pages benefit too. The lab LCP target of 2.5 s on slow 4G is not met yet. The fix is a server-rendered home hero (next phase). On typical 4G it should be lower.

Bundle: the main script is 159 KB gzipped. The 3D arena is 151 KB gzipped and smooth scrolling 6 KB. Both load only on devices that get the 3D, and only after the page loads. Lighthouse runs on a software renderer, so it measures the still-image path. A phone or laptop with a real GPU also downloads and runs the arena after load.

## Security review

- **CSP** is unchanged except `frame-src https://www.openstreetmap.org` (the map). No inline scripts. The business details are a non-executable JSON-LD block. No new third-party scripts and no analytics.
- **No new API endpoints.** Website pages read only the existing public facility, court-status and availability data, which contains no customer data.
- **Admin:** one field added (map pin) in the owner's Settings, under the same permissions.
- **No uploads were added.** Media management waits for a storage decision.
- **No secrets were added.** Map, directions and WhatsApp links need no keys.
- Compression applies to text files only. Video keeps byte-range support, which iPhones need.
- **Still open (owner decisions):** the public repo, and "My bookings" showing a phone number's upcoming slots (ADR-027).

## Deploy steps

1. Merge the pull request into `main`. Render auto-deploys `main`. **Done for PR #13 and PR #14.**
2. In Render → Environment, set `VITE_PUBLIC_ORIGIN=https://smashitup.in`. This is used at build time for canonical links, the link-preview image and the sitemap. Also set `PUBLIC_BASE_URL=https://smashitup.in`. `ALLOWED_HOSTS` and `CORS_ORIGINS` can stay at their defaults while `APP_ENV=staging`, because the site and API share one origin. **Done 14 Dec.**
3. Connect `smashitup.in` in Render (custom domain) and add the DNS records it shows at BigRock: `@` A `216.24.57.1` and `www` CNAME `smash-it-up.onrender.com`. **Done 14 Dec; both domains verified with certificates.**
4. Check: `/`, `/book`, `/tour`, `/contact`, `/sitemap.xml`, video playback on an iPhone, and the Kannada switch.
5. Print the QR stickers only after step 3 **and** once ADR-030 (permanent codes, PR #18) is live. Scan each code on a phone first. `uv run scripts/build_qr_posters.py --out <folder>` writes the print files.
6. Submit the sitemap in Google Search Console and create the Google Business Profile at the same pin.

**Rollback:** use Render → Deploys → Rollback, or revert the merge commit on `main`.

**Backups:** take a Neon export before the deploy. The website adds no database migrations.

**Monitoring:** keep the UptimeRobot ping on `/api/v1/health`.

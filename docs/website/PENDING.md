# Smash It Up website: pending owner items

Unknown facts are hidden on the site, or shown as clearly marked placeholders, until you confirm them.

## Business facts

1. **Paddle and ball rental:** shown as "₹50 per paddle, ball included · indicative, confirm at the desk". This is a typical market rate, not your price. Set it in `site/content.ts` (`rentalRupeesPerPaddle`).
2. **Opening days:** the site shows today's hours from the booking system (5:00 AM – 11:00 PM). Are you open all 7 days? Search-engine opening hours are left out until you confirm.
3. **Address:** the site uses KT No 71, 9th Cross, Chamundeswari Nagar, Opposite District Jail, Bannur Road, Mandya 571401. Please also fill it in Admin → Settings, together with the new **map pin** field (12.5141592, 76.8805847).
4. **"Mandya's 1st premium pickleball court":** taken from your signboard and shown on About. Confirm you are happy to make this claim online.
5. **GST:** the booking system treats prices as including 18% GST. Is KVS Ventures registered, and does ₹400 include it?
6. **FAQ gaps:** parking, footwear rule, drinking water, washrooms, changing room, coaching, and the text of the venue rules board.
7. **Optional:** About story, email address, Instagram, Facebook and YouTube links.
8. **Kannada:** a native speaker should review the site's Kannada. Also confirm the name spelling: ಅಪ್ (usual) or ಅಫ್ (signboard).

## Policies (drafts)

Privacy, Terms and Cancellation are drafted from how the system works and show a "Draft for owner review" note. Please review them, ideally with a lawyer, especially liability, governing law, how refunds are paid back and how long records are kept. Then set `policiesApproved: true`.

## Files to send (Drive or cable, not WhatsApp)

- Camera originals of the court and paddle clips, a vector logo (SVG, AI or CDR), and new evening footage in **portrait and landscape**: walk-in, through the net, both courts wide, a rally from behind (only players who agree), and a paddle close-up.
- 360° panoramas: see TOUR_CAPTURE_GUIDE.md.

## Domain: smashitup.in (live since 14 Dec)

1. **Finish BigRock's domain verification before 10 March 2027.** BigRock shows eKYC (via Digio) and email verification as pending for smashitup.in. If they are not done by then, BigRock deactivates the domain and the site stops loading at smashitup.in. Do both in BigRock → Orders → smashitup.in (the "Resend Email" button covers the email part).
2. **Domain Protect+ invoice (₹1,766.46, emailed 10 Dec):** an optional security add-on, unpaid. The domain is registered until 10 Dec 2029 and works without it. Your call.
3. **Turn on two-step login for the BigRock account** (BigRock offers it on the dashboard). Whoever controls that account controls the site's address.
4. **Delete `BOOTSTRAP_OWNER_PASSWORD` in Render → Environment** once the owner has signed in, as `render.yaml` says. It is still set.

## Decisions and approvals

| Item | Why it waits |
|---|---|
| Merge PR #18 (permanent QR codes), then print the stickers | Merging deploys the site and runs migration 0010 on the live database. Print only after all five codes scan correctly on a phone |
| Higgsfield shots 1 to 3 (22.5 to 37.5 credits) | Spending (HIGGSFIELD_SHOTS.md) |
| Storage for admin uploads (photos, gallery, 360°), e.g. Cloudflare R2 free tier | New account. Render's free disk is wiped on every deploy |
| Analytics (privacy-friendly) | Provider choice and a CSP change. Events are already wired and do nothing until set up |
| Make the GitHub repo private | Repo visibility |
| "My bookings" shows any phone number's upcoming slots (ADR-027) | Privacy trade-off you chose earlier. Keep it? |
| Keep "request, then we call" until Razorpay | Recommended, to avoid unpaid no-shows |

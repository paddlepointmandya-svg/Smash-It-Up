# Higgsfield shot list (awaiting owner approval)

**Status: nothing generated, 0 credits spent.** Account: Lite plan, 100 credits. Live quotes (14 Dec 2026), Seedance 2.0 Mini, silent, 16:9: **5 s at 480p = 2.5 credits**, **5 s at 720p = 5 credits**.

## Recommendation

The real footage already covers the hero, court hire, gear and gallery. The 3D paddle and ball are drawn in code. So AI video is optional. If you want it, approve only shots 1 to 3. They add slow, moving headers where today the pages use still photos.

| # | Shot | Source photo (real) | Where it goes | 480p test | 720p final | Retake buffer |
|---|---|---|---|---|---|---|
| 1 | Slow push-in toward the entrance | `exterior` (I09) | Visit page header | 2.5 | 5 | 5 |
| 2 | Slow sideways slide across the hall | `court-windows` (I16) | About / Tour header | 2.5 | 5 | 5 |
| 3 | Low glide over the court toward the net | `court-wide` (I17) | Pricing header | 2.5 | 5 | 5 |
| 4 | Slow orbit around paddles and ball (optional) | `gear-top` (I05) | Gear section | 2.5 | 5 | 0 |

**Totals:** shots 1 to 3 cost 22.5 credits without retakes and 37.5 at most. Shot 4 adds 7.5. Everything stays inside the 73-credit ceiling from the brief and leaves at least 55 credits for the month.

## Prompts (image-to-video, real photo as the first frame)

All shots share these rules: 16:9, 5 s, silent, slow and steady camera, realistic light, and no people, hands, vehicles, new objects, logos or text changes.

1. *Slow, steady dolly-in toward the building entrance at eye level. Keep the building, blue signboard, entrance decorations and trees exactly as in the photo. No people, no vehicles, no new objects, no text changes, no camera shake. Natural daylight.*
2. *Slow lateral camera slide from left to right across the indoor hall at eye level. Keep the courts, nets, banners and windows exactly as in the photo. No people, no new objects, no text changes. Realistic indoor light.*
3. *Low, slow forward glide along the court surface toward the net, smooth gimbal. Keep the court colours, white lines, net and banners exactly as in the photo. No people, no ball, no new objects, no text changes.*
4. *Slow 20-degree orbit around the two paddles and the ball resting on the court line, shallow depth of field. Keep the paddles, ball and lines exactly as in the photo. No hands, no people, no text changes.*

## Risks

- AI models often warp lettering. Shot 1 shows the signboard, so check the text frame by frame and reject any distortion.
- Each clip must be checked against the photo. If anything that doesn't exist appears, discard it.

## After approval

1. Upload only the approved source photos to Higgsfield, generate each 480p test, then the 720p final.
2. Encode for the web: muted, H.264, poster frame, under 3 MB, loop with a crossfade, just like the real clips (`build_media.py`).
3. Add each clip to `frontend/src/site/media.ts` with `origin: "ai"`. The site then labels it **"AI-generated promotional visual"** wherever it plays. It never appears as venue footage.

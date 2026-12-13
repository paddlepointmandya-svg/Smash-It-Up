import type { Lang } from "./i18n";
import { MEDIA } from "./media.generated";

export type ImageKey = keyof typeof MEDIA.images;
export type VideoKey = keyof typeof MEDIA.videos;

/**
 * Where each picture came from. Everything on the site today is real footage from the venue; anything made with
 * AI (Higgsfield, after the owner approves the shot list) must be added as "ai" and is labelled on screen.
 */
export type MediaOrigin = "real" | "ai";

interface Meta {
  alt: Record<Lang, string>;
  origin: MediaOrigin;
  tag: "courts" | "gear" | "venue";
}

export const IMAGE_META: Record<ImageKey, Meta> = {
  "court-wide": {
    alt: {
      en: "A blue pickleball court with white lines, green surround and banners at Smash It Up",
      kn: "Smash It Up ನಲ್ಲಿ ಬಿಳಿ ಗೆರೆಗಳು ಮತ್ತು ಹಸಿರು ಸುತ್ತಿನ ನೀಲಿ ಪಿಕಲ್‌ಬಾಲ್ ಕೋರ್ಟ್",
    },
    origin: "real",
    tag: "courts",
  },
  "court-windows": {
    alt: {
      en: "The indoor hall with a pickleball court and windows along the wall",
      kn: "ಕಿಟಕಿಗಳಿರುವ ಒಳಾಂಗಣ ಹಾಲ್ ಮತ್ತು ಪಿಕಲ್‌ಬಾಲ್ ಕೋರ್ಟ್",
    },
    origin: "real",
    tag: "courts",
  },
  "court-baseline": {
    alt: { en: "View down a pickleball court from the baseline towards the net", kn: "ಬೇಸ್‌ಲೈನ್‌ನಿಂದ ನೆಟ್ ಕಡೆಗೆ ಕೋರ್ಟ್‌ನ ನೋಟ" },
    origin: "real",
    tag: "courts",
  },
  "court-chase": {
    alt: { en: "A pickleball court with a Chase Greatness banner", kn: "Chase Greatness ಬ್ಯಾನರ್ ಇರುವ ಪಿಕಲ್‌ಬಾಲ್ ಕೋರ್ಟ್" },
    origin: "real",
    tag: "courts",
  },
  "court-side": {
    alt: { en: "Side view of an empty pickleball court inside the hall", kn: "ಹಾಲ್‌ನೊಳಗಿನ ಖಾಲಿ ಪಿಕಲ್‌ಬಾಲ್ ಕೋರ್ಟ್‌ನ ಪಕ್ಕದ ನೋಟ" },
    origin: "real",
    tag: "courts",
  },
  "gear-top": {
    alt: { en: "Two pickleball paddles and a ball resting on the court line", kn: "ಕೋರ್ಟ್ ಗೆರೆಯ ಮೇಲೆ ಎರಡು ಪ್ಯಾಡಲ್ ಮತ್ತು ಒಂದು ಬಾಲ್" },
    origin: "real",
    tag: "gear",
  },
  exterior: {
    alt: { en: "The Smash It Up building with the blue KVS Ventures signboard", kn: "ನೀಲಿ KVS Ventures ಫಲಕವಿರುವ Smash It Up ಕಟ್ಟಡ" },
    origin: "real",
    tag: "venue",
  },
};

export const VIDEO_META: Record<VideoKey, Meta> = {
  enter: { alt: { en: "Moving through the net onto the courts", kn: "ನೆಟ್ ದಾಟಿ ಕೋರ್ಟ್‌ಗೆ ಬರುವ ದೃಶ್ಯ" }, origin: "real", tag: "courts" },
  court: {
    alt: { en: "A pickleball court seen from the baseline", kn: "ಬೇಸ್‌ಲೈನ್‌ನಿಂದ ಕಾಣುವ ಪಿಕಲ್‌ಬಾಲ್ ಕೋರ್ಟ್" },
    origin: "real",
    tag: "courts",
  },
  gear: {
    alt: { en: "Paddles and a ball resting against the net", kn: "ನೆಟ್‌ಗೆ ಒರಗಿಸಿದ ಪ್ಯಾಡಲ್‌ಗಳು ಮತ್ತು ಬಾಲ್" },
    origin: "real",
    tag: "gear",
  },
  orbit: {
    alt: { en: "The camera circles two paddles and a ball on the court", kn: "ಕೋರ್ಟ್ ಮೇಲಿನ ಪ್ಯಾಡಲ್ ಮತ್ತು ಬಾಲ್ ಸುತ್ತ ತಿರುಗುವ ಕ್ಯಾಮೆರಾ" },
    origin: "real",
    tag: "gear",
  },
  pan: {
    alt: { en: "A slow pan across a court and its banners", kn: "ಕೋರ್ಟ್ ಮತ್ತು ಬ್ಯಾನರ್‌ಗಳ ಮೇಲೆ ನಿಧಾನವಾಗಿ ಸಾಗುವ ನೋಟ" },
    origin: "real",
    tag: "courts",
  },
};

export function imageSrcSet(key: string, sizes: readonly number[], ext: "avif" | "webp"): string {
  return sizes.map((w) => `/media/${key}-${w}.${ext} ${w}w`).join(", ");
}

export function videoPoster(key: VideoKey, wide: boolean): string {
  return `/media/${key}-poster-${wide ? 1280 : 640}.webp`;
}

export function videoSrc(key: VideoKey, small: boolean): string {
  return `/media/${key}-${small ? 480 : 720}.mp4`;
}

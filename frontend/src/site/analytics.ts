/**
 * Privacy-conscious event tracking. No provider is wired in yet (that needs the owner's choice and a CSP change),
 * so events go nowhere unless a provider registers itself on `window.siuAnalytics`. Never pass names, phone
 * numbers or booking references here: only the event name and coarse, non-personal properties.
 */
export type SiteEvent =
  | "hero_cta"
  | "book_click"
  | "court_tap"
  | "tour_stop"
  | "tour_hotspot"
  | "gallery_open"
  | "directions_click"
  | "call_click"
  | "whatsapp_click"
  | "copy_address"
  | "language_switch"
  | "map_load";

type Props = Record<string, string | number | boolean>;

declare global {
  interface Window {
    siuAnalytics?: (event: SiteEvent, props?: Props) => void;
  }
}

export function track(event: SiteEvent, props?: Props): void {
  try {
    window.siuAnalytics?.(event, props);
  } catch {
    /* analytics must never break the page */
  }
}

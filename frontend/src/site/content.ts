/**
 * Business facts for the public website.
 *
 * Every value here was confirmed by the owner, read off the venue's own signboard, or comes from the booking
 * system. Anything still unknown is `null` and listed in PENDING.md: the site hides it until it is filled in.
 * Live values (price, hours, courts, booking rules) come from the API first; these are only the fallback.
 */
export const SITE = {
  name: "Smash It Up",
  operator: "KVS Ventures",
  legalName: "KVS Ventures LLP", // signboard
  sport: "Pickleball",
  phone: "8904534545", // desk phone (signboard and booking system)
  email: null as string | null, // PENDING
  /** Owner's address. Admin → Settings overrides it once the venue address is filled in there. */
  address: ["KT No 71, 9th Cross, Chamundeswari Nagar", "Opposite District Jail, Bannur Road", "Mandya 571401, Karnataka"],
  /** Owner's Google Maps pin (maps.app.goo.gl/JPxRqqeu1HqVP6Sm9). */
  geo: { lat: 12.5141592, lng: 76.8805847 },
  /** Owner: open 5 am to 11 pm. The booking system's opening hours are shown first when available. */
  hours: { open: "5:00 AM", close: "11:00 PM" },
  /** Owner asked for a typical market rate until the real price is set (PENDING). Shown as indicative. */
  rentalRupeesPerPaddle: 50,
  /** How the desk takes payment (owner). */
  payAtDesk: ["Cash", "UPI", "Card"],
  social: { instagram: null as string | null, facebook: null as string | null, youtube: null as string | null }, // PENDING
  /** Optional founder story for the About page (PENDING). Hidden while null. */
  aboutStory: null as { en: string; kn: string } | null,
  /** Policy pages show a "draft" note until the owner approves them. */
  policiesApproved: false,
  policiesUpdated: "14 December 2026",
} as const;

export const DIRECTIONS_URL = `https://www.google.com/maps/dir/?api=1&destination=${SITE.geo.lat},${SITE.geo.lng}`;

export function mapEmbedUrl(lat: number = SITE.geo.lat, lng: number = SITE.geo.lng): string {
  const dx = 0.0045;
  const dy = 0.0028;
  const bbox = [lng - dx, lat - dy, lng + dx, lat + dy].map((n) => n.toFixed(5)).join(",");
  return `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${lat},${lng}`;
}

/** Public URL of the site, for canonical links and structured data. */
export function publicOrigin(): string {
  const fromBuild = (import.meta.env.VITE_PUBLIC_ORIGIN as string | undefined)?.replace(/\/+$/, "");
  return fromBuild || (typeof window === "undefined" ? "" : window.location.origin);
}

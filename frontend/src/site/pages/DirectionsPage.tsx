import { Navigation } from "lucide-react";
import { useEffect } from "react";
import { DIRECTIONS_URL, SITE } from "../content";

/**
 * `/directions`: the target of the printed "Find us" QR code. It hands straight over to Google Maps, so the sticker
 * stays the same (ADR-030) even if the map link ever has to change. It ships in the main bundle so a scan on mobile
 * data needs no second request.
 */
export const handOver = {
  /** Replace, not push: Back from Google Maps returns to wherever the visitor scanned from. */
  go: (url: string) => window.location.replace(url),
};

export function DirectionsPage() {
  useEffect(() => {
    handOver.go(DIRECTIONS_URL);
  }, []);
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-5 bg-night p-6 text-center text-chalk">
      <p className="text-lg text-mist">Opening Google Maps…</p>
      <a
        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-lime bg-lime px-5 font-semibold text-night transition hover:bg-lime-dim"
        href={DIRECTIONS_URL}
      >
        <Navigation className="size-4" aria-hidden /> Directions to {SITE.name}
      </a>
    </main>
  );
}

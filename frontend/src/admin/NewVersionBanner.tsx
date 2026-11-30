import { useEffect, useState } from "react";
import { Button } from "../design-system";

const ENTRY = /\/assets\/index-[\w-]+\.js/;
const EVERY_MS = 5 * 60_000;

/** Desk tablets stay open all day; after a deploy they'd keep running the old app. Offer a one-tap refresh. */
export function NewVersionBanner() {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    const current = [...document.scripts]
      .map((s) => s.src.match(ENTRY)?.[0])
      .find(Boolean);
    if (!current) return; // dev server: no hashed entry
    const check = async () => {
      try {
        const html = await (await fetch("/", { cache: "no-store" })).text();
        const latest = html.match(ENTRY)?.[0];
        if (latest && latest !== current) setStale(true);
      } catch {
        /* offline: try again later */
      }
    };
    const id = window.setInterval(check, EVERY_MS);
    const onFocus = () => void check();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, []);
  if (!stale) return null;
  return (
    <div
      role="status"
      className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-lime/50 bg-lime/10 px-4 py-3"
    >
      <p className="font-semibold">A new version of CourtOS is ready.</p>
      <Button size="sm" onClick={() => window.location.reload()}>
        Refresh now
      </Button>
    </div>
  );
}

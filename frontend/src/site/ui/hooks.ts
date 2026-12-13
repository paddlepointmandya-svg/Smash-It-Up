import { type RefObject, useEffect, useState } from "react";

function useMedia(query: string, fallback = false): boolean {
  const [match, setMatch] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query).matches : fallback,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}

export function usePrefersReducedMotion(): boolean {
  return useMedia("(prefers-reduced-motion: reduce)");
}

export function useIsDesktop(): boolean {
  return useMedia("(min-width: 1024px)");
}

/** True when the visitor asked to save data or is on a very slow connection: skip video and 3D. */
export function useSaveData(): boolean {
  const [save] = useState(() => {
    const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    return Boolean(c?.saveData) || c?.effectiveType === "2g" || c?.effectiveType === "slow-2g";
  });
  return save;
}

export function useInView<T extends Element>(ref: RefObject<T | null>, rootMargin = "0px", once = false): boolean {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!("IntersectionObserver" in window)) {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        const hit = Boolean(entries[0]?.isIntersecting);
        setInView(hit);
        if (hit && once) io.disconnect();
      },
      { rootMargin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, rootMargin, once]);
  return inView;
}

/**
 * 0 → 1 as an element scrolls through the viewport. `mode="pin"`: progress across a tall section whose child is
 * sticky; `mode="exit"`: how far the element has scrolled out of the top of the viewport.
 */
export function useScrollProgress<T extends HTMLElement>(ref: RefObject<T | null>, mode: "pin" | "exit" = "pin"): number {
  const [p, setP] = useState(0);
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      const raw = mode === "pin" ? -r.top / Math.max(1, r.height - vh) : -r.top / Math.max(1, r.height);
      const next = Math.round(Math.max(0, Math.min(1, raw)) * 200) / 200;
      setP((prev) => (prev === next ? prev : next));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [ref, mode]);
  return p;
}

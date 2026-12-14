import clsx from "clsx";
import type Lenis from "lenis";
import { useEffect, useRef, useState } from "react";
import { Logo } from "../../design-system";
import { useCopy } from "../i18n";

const fine = () => typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;
const reduced = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let lenis: Lenis | null = null;
/** Open scroll locks (intro, gallery viewer, menu). Counted at module level so a lock taken before Lenis loads, or
 * released on a page without smooth scroll, is never lost. */
let locks = 0;
if (typeof window !== "undefined") {
  window.addEventListener("siu:scroll-lock", () => {
    locks++;
    lenis?.stop();
  });
  window.addEventListener("siu:scroll-unlock", () => {
    locks = Math.max(0, locks - 1);
    if (!locks) lenis?.start();
  });
}

/** Smooth, inertial wheel scrolling on computers (touch keeps native scrolling). Off for reduced motion. */
export function useSmoothScroll(enabled: boolean, routeKey: string): void {
  useEffect(() => {
    if (!enabled || !fine() || reduced()) return;
    let cancelled = false;
    import("lenis").then(({ default: L }) => {
      if (cancelled) return;
      lenis = new L({
        autoRaf: true,
        anchors: true,
        lerp: 0.09,
        prevent: (node: HTMLElement) => Boolean(node.closest?.("dialog, [data-lenis-prevent]")),
      });
      if (locks > 0) lenis.stop();
    });
    return () => {
      cancelled = true;
      lenis?.destroy();
      lenis = null;
    };
  }, [enabled, routeKey]);
}

/** Scroll to a page position, smoothly (through Lenis when it is running). */
export function scrollToY(top: number): void {
  if (lenis) lenis.scrollTo(top, { duration: 2.2 });
  else window.scrollTo({ top, behavior: reduced() ? "auto" : "smooth" });
}

/** Thin lime line at the top of the page showing how far you've scrolled. */
export function ScrollProgress() {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0;
    const draw = () => {
      frame = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (bar.current) bar.current.style.transform = `scaleX(${max > 0 ? window.scrollY / max : 0})`;
    };
    const on = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    draw();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => {
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return <div ref={bar} className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 origin-left scale-x-0 bg-lime no-print" aria-hidden />;
}

/**
 * Custom cursor for computers: a lime dot plus a trailing ring that grows over links and shows a short label
 * (data-cursor). Elements with data-magnetic lean toward the pointer. The system cursor only hides once the custom
 * one is actually drawing, and comes back the moment the pointer leaves the window.
 */
export function Cursor() {
  const dot = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const [label, setLabel] = useState("");
  const [hot, setHot] = useState(false);

  useEffect(() => {
    if (!fine() || reduced()) return;
    const root = document.documentElement;
    let x = -100;
    let y = -100;
    let rx = x;
    let ry = y;
    let raf = 0;
    let magnet: HTMLElement | null = null;

    const release = () => {
      if (magnet) magnet.style.transform = "";
      magnet = null;
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      x = e.clientX;
      y = e.clientY;
      if (!root.classList.contains("has-cursor")) {
        rx = x;
        ry = y;
        root.classList.add("has-cursor");
      }
      const m = (e.target as Element | null)?.closest?.<HTMLElement>("[data-magnetic]") ?? null;
      if (m !== magnet) release();
      if (m) {
        magnet = m;
        const r = m.getBoundingClientRect();
        m.style.transform = `translate3d(${(x - (r.left + r.width / 2)) * 0.22}px, ${(y - (r.top + r.height / 2)) * 0.3}px, 0)`;
      }
    };
    const over = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.<HTMLElement>("a, button, summary, [data-cursor]") ?? null;
      setHot(Boolean(el));
      setLabel(el?.dataset.cursor ?? "");
    };
    const leave = () => {
      root.classList.remove("has-cursor");
      release();
    };
    const tick = () => {
      rx += (x - rx) * 0.2;
      ry += (y - ry) * 0.2;
      if (dot.current) dot.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      if (ring.current) ring.current.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerover", over, { passive: true });
    document.addEventListener("pointerleave", leave);
    window.addEventListener("blur", leave);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerover", over);
      document.removeEventListener("pointerleave", leave);
      window.removeEventListener("blur", leave);
      release();
      root.classList.remove("has-cursor");
    };
  }, []);

  return (
    <>
      <div ref={dot} className="cursor-dot" aria-hidden />
      <div ref={ring} className={clsx("cursor-ring", hot && "is-hot", label && "has-label")} aria-hidden>
        <span>{label}</span>
      </div>
    </>
  );
}

/**
 * First-visit intro for the 3D home page: logo, a 000→100 counter tied to the real loading of the arena, then a
 * curtain lifts. Skippable; at most ~3.5 s; once per browser session.
 */
export function Preloader({ onDone }: { onDone: () => void }) {
  const { t } = useCopy();
  const [count, setCount] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const target = useRef(12);
  const done = useRef(false);
  const exit = useRef(0);
  const release = useRef<(() => void) | null>(null);

  const finish = (fast = false) => {
    if (done.current) return;
    done.current = true;
    setLeaving(true);
    exit.current = window.setTimeout(
      () => {
        release.current?.();
        try {
          sessionStorage.setItem("siu.intro", "1");
        } catch {
          /* fine: the intro may show again next visit */
        }
        onDone();
      },
      fast ? 350 : 1000,
    );
  };

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.intro = "pending";
    window.dispatchEvent(new Event("siu:scroll-lock"));
    let released = false;
    release.current = () => {
      if (released) return;
      released = true;
      delete root.dataset.intro;
      window.dispatchEvent(new Event("siu:scroll-unlock"));
    };
    const started = performance.now();
    const loading = () => (target.current = Math.max(target.current, 62));
    const ready = () => (target.current = 100);
    window.addEventListener("siu:3d-loading", loading);
    window.addEventListener("siu:3d-ready", ready);
    void document.fonts?.ready.then(() => (target.current = Math.max(target.current, 34)));
    let raf = 0;
    let shown = 0;
    const tick = () => {
      const elapsed = performance.now() - started;
      if (elapsed > 3400) {
        // Deadline: end the intro now, whatever is still loading.
        setCount(100);
        finish(true);
        return;
      }
      const goal = elapsed < 900 ? Math.min(target.current, 90) : target.current;
      shown = Math.min(goal, shown + Math.max(0.35, (goal - shown) * 0.07));
      setCount(shown);
      if (shown >= 99.9 && elapsed >= 900) finish();
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && finish(true);
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(exit.current);
      // Leaving mid-intro (e.g. Back) must not keep the next page locked.
      release.current?.();
      release.current = null;
      window.removeEventListener("siu:3d-loading", loading);
      window.removeEventListener("siu:3d-ready", ready);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <div className={clsx("preloader fixed inset-0 z-[80] bg-night", leaving && "is-leaving")} role="status" aria-label={t.home.loading}>
      <div className="preloader-inner flex h-full flex-col justify-between p-6 sm:p-10">
        <div className="flex items-center justify-between">
          <Logo size={52} />
          <button
            type="button"
            onClick={() => finish(true)}
            className="min-h-10 rounded-full border border-line px-4 text-xs font-bold uppercase tracking-[0.2em] text-fog hover:border-lime hover:text-lime"
          >
            {t.home.skip}
          </button>
        </div>
        <p className="display-xl text-[18vw] leading-[0.82] sm:text-[13vw]" aria-hidden>
          Smash <span className="text-lime">It Up</span>
        </p>
        <div className="flex items-end justify-between gap-6">
          <p className="max-w-[12rem] text-xs font-semibold uppercase tracking-[0.25em] text-fog">{t.home.loading}</p>
          <p className="scoreboard text-7xl leading-none text-lime sm:text-9xl" aria-hidden>
            {String(Math.round(count)).padStart(3, "0")}
          </p>
        </div>
      </div>
      <div className="absolute inset-x-0 bottom-0 h-1 bg-line/60">
        <div className="h-full origin-left bg-lime" style={{ transform: `scaleX(${count / 100})` }} />
      </div>
    </div>
  );
}

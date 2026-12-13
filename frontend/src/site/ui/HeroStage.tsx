import clsx from "clsx";
import { useEffect, useRef, useState } from "react";
import type { HeroScene } from "../three/heroScene";
import { usePrefersReducedMotion, useSaveData } from "./hooks";

function canUseWebGL2(): boolean {
  try {
    return Boolean(document.createElement("canvas").getContext("webgl2"));
  } catch {
    return false;
  }
}

function isLowPower(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 3;
}

/**
 * Live WebGL only where it costs nothing noticeable: computers with a mouse or trackpad, and high-end phones.
 * Everyone else gets the same render as a still image with a light CSS float, so phones stay fast.
 */
function liveAllowed(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const fine = typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;
  const strongPhone = (nav.hardwareConcurrency ?? 0) >= 8 && (nav.deviceMemory ?? 0) >= 8;
  return fine || strongPhone;
}

/**
 * Square 3D stage for the hero. A still render shows first (and stays if WebGL is unavailable, the device is
 * very weak or the visitor saves data); the live scene fades in once its first frame is drawn.
 */
export function HeroStage({ className, scrollProgress }: { className?: string; scrollProgress: number }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<HeroScene | null>(null);
  const [live, setLive] = useState(false);
  const reduced = usePrefersReducedMotion();
  const saveData = useSaveData();

  useEffect(() => {
    const el = canvas.current;
    if (!el || saveData || !liveAllowed() || !canUseWebGL2()) return;
    const nav = navigator as Navigator & { deviceMemory?: number };
    if ((nav.deviceMemory ?? 8) <= 1) return;
    let cancelled = false;
    let lost = false;
    const onLost = (e: Event) => {
      e.preventDefault();
      lost = true;
      setLive(false);
    };
    el.addEventListener("webglcontextlost", onLost);

    // Wait for the page to settle so the 3D never competes with the first paint.
    const ric = typeof window.requestIdleCallback === "function" ? window.requestIdleCallback.bind(window) : null;
    const boot = () => {
      import("../three/heroScene")
        .then(({ createHeroScene }) =>
          createHeroScene(el, {
            reducedMotion: reduced,
            lowPower: isLowPower(),
            logoUrl: "/brand/smash-it-up-logo.webp",
            onReady: () => !cancelled && !lost && setLive(true),
          }),
        )
        .then((s) => {
          if (cancelled) s.dispose();
          else {
            scene.current = s;
            if (import.meta.env.DEV) (window as unknown as { __siuHero?: HeroScene }).__siuHero = s;
          }
        })
        .catch(() => setLive(false));
    };
    // Start only after the page has loaded and gone idle: the 3D never competes with first paint or first input.
    let handle: number | ReturnType<typeof setTimeout> = 0;
    const schedule = () => {
      handle = ric !== null ? ric(boot, { timeout: 2500 }) : setTimeout(boot, 600);
    };
    if (document.readyState === "complete") schedule();
    else window.addEventListener("load", schedule, { once: true });

    const io = new IntersectionObserver((entries) =>
      scene.current?.setActive(Boolean(entries[0]?.isIntersecting) && !document.hidden),
    );
    if (wrap.current) io.observe(wrap.current);
    const onVisibility = () => scene.current?.setActive(!document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    const ro = new ResizeObserver(() => scene.current?.resize());
    ro.observe(el);
    const fine = window.matchMedia("(pointer: fine)").matches;
    const onMove = (e: PointerEvent) =>
      scene.current?.setPointer((e.clientX / window.innerWidth - 0.5) * 2, (e.clientY / window.innerHeight - 0.5) * 2);
    if (fine) window.addEventListener("pointermove", onMove, { passive: true });

    return () => {
      cancelled = true;
      window.removeEventListener("load", schedule);
      if (ric !== null) window.cancelIdleCallback(handle as number);
      else clearTimeout(handle as ReturnType<typeof setTimeout>);
      io.disconnect();
      ro.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pointermove", onMove);
      el.removeEventListener("webglcontextlost", onLost);
      scene.current?.dispose();
      scene.current = null;
    };
  }, [reduced, saveData]);

  useEffect(() => {
    scene.current?.setScroll(scrollProgress);
  }, [scrollProgress]);

  return (
    <div ref={wrap} className={clsx("aspect-square", className ?? "relative")} aria-hidden>
      <div className="hero-floor-glow absolute inset-[12%_8%_-4%] rounded-full" />
      <picture>
        <source
          type="image/avif"
          srcSet="/media/hero-3d-720.avif 720w, /media/hero-3d-1200.avif 1200w"
          sizes="(min-width: 1024px) 50vw, 90vw"
        />
        <img
          src="/media/hero-3d-1200.webp"
          srcSet="/media/hero-3d-720.webp 720w, /media/hero-3d-1200.webp 1200w"
          sizes="(min-width: 1024px) 50vw, 90vw"
          alt=""
          width={1200}
          height={1200}
          decoding="async"
          fetchPriority="high"
          className={clsx("hero-still absolute inset-0 size-full transition-opacity duration-700", live ? "opacity-0" : "opacity-100")}
        />
      </picture>
      <canvas
        ref={canvas}
        className={clsx("absolute inset-0 size-full transition-opacity duration-700", live ? "opacity-100" : "opacity-0")}
      />
    </div>
  );
}

import clsx from "clsx";

/**
 * The paddle and ball as a still render (made from the same 3D scene), with a slow CSS float. Shown on devices
 * that don't get the live arena, and behind the arena while it loads.
 */
export function HeroStill({ className }: { className?: string }) {
  return (
    <div className={clsx("aspect-square", className ?? "relative")} aria-hidden>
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
          className="hero-still absolute inset-0 size-full"
        />
      </picture>
    </div>
  );
}

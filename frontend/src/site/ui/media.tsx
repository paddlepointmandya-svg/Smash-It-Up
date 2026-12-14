import clsx from "clsx";
import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useCopy } from "../i18n";
import { IMAGE_META, type ImageKey, VIDEO_META, type VideoKey, imageSrcSet, videoPoster, videoSrc } from "../media";
import { MEDIA } from "../media.generated";
import { usePrefersReducedMotion, useSaveData } from "./hooks";

export function Picture({
  id,
  sizes = "100vw",
  className,
  imgClassName,
  priority = false,
  alt,
}: {
  id: ImageKey;
  sizes?: string;
  className?: string;
  imgClassName?: string;
  priority?: boolean;
  alt?: string;
}) {
  const { lang } = useCopy();
  const m = MEDIA.images[id];
  const largest = m.sizes[m.sizes.length - 1];
  return (
    <picture className={className}>
      <source type="image/avif" srcSet={imageSrcSet(id, m.sizes, "avif")} sizes={sizes} />
      <source type="image/webp" srcSet={imageSrcSet(id, m.sizes, "webp")} sizes={sizes} />
      <img
        src={`/media/${id}-${largest}.webp`}
        alt={alt ?? IMAGE_META[id].alt[lang]}
        width={m.w}
        height={m.h}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : "auto"}
        decoding="async"
        className={imgClassName}
      />
    </picture>
  );
}

/**
 * Muted, looping background video. Loads only near the viewport, pauses off screen, shows the poster instead
 * for reduced motion or data saver, and (WCAG 2.2.2) can carry a visible pause button.
 */
export function LoopVideo({
  id,
  className,
  pauseButton = false,
  decorative = true,
  priority = false,
}: {
  id: VideoKey;
  className?: string;
  pauseButton?: boolean;
  decorative?: boolean;
  /** At the top of the page: show the poster straight away instead of when the section comes near. */
  priority?: boolean;
}) {
  const { lang } = useCopy();
  const ref = useRef<HTMLVideoElement>(null);
  const reduced = usePrefersReducedMotion();
  const saveData = useSaveData();
  const [src, setSrc] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [wide] = useState(() => typeof window !== "undefined" && window.innerWidth >= 768);
  const still = reduced || saveData;
  const [near, setNear] = useState(priority);

  useEffect(() => {
    const v = ref.current;
    if (near || !v) return;
    if (!("IntersectionObserver" in window)) return setNear(true);
    const io = new IntersectionObserver((entries) => entries[0]?.isIntersecting && setNear(true), { rootMargin: "1200px 0px" });
    io.observe(v);
    return () => io.disconnect();
  }, [near]);

  useEffect(() => {
    const v = ref.current;
    if (!v || still || !("IntersectionObserver" in window)) return;
    v.muted = true;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setSrc((s) => s ?? videoSrc(id, !wide));
          if (!paused) v.play().catch(() => undefined);
        } else v.pause();
      },
      { rootMargin: "240px 0px" },
    );
    io.observe(v);
    return () => io.disconnect();
  }, [id, still, wide, paused]);

  useEffect(() => {
    if (src && !paused) ref.current?.play().catch(() => undefined);
  }, [src, paused]);

  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    if (v.paused) {
      setPaused(false);
      v.play().catch(() => undefined);
    } else {
      setPaused(true);
      v.pause();
    }
  };

  return (
    <>
      <video
        ref={ref}
        className={clsx("object-cover", className)}
        poster={near ? videoPoster(id, wide) : undefined}
        src={src ?? undefined}
        muted
        loop
        playsInline
        preload="none"
        aria-hidden={decorative || undefined}
        aria-label={decorative ? undefined : VIDEO_META[id].alt[lang]}
        disablePictureInPicture
      />
      {pauseButton && !still ? (
        <button
          type="button"
          onClick={toggle}
          className="absolute bottom-4 right-4 z-20 grid size-10 place-items-center rounded-full border border-chalk/25 bg-night/60 text-chalk backdrop-blur transition hover:border-lime hover:text-lime"
          aria-label={paused ? "Play background video" : "Pause background video"}
        >
          {paused ? <Play className="size-4" aria-hidden /> : <Pause className="size-4" aria-hidden />}
        </button>
      ) : null}
    </>
  );
}

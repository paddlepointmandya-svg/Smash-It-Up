import clsx from "clsx";
import { ChevronLeft, ChevronRight, Play, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { track } from "../analytics";
import { useCopy } from "../i18n";
import { IMAGE_META, type ImageKey, VIDEO_META, type VideoKey, videoPoster, videoSrc } from "../media";
import { usePageMeta } from "../seo";
import { Container, PageHero, Reveal } from "../ui/bits";
import { Picture } from "../ui/media";

type Item = { kind: "image"; id: ImageKey; tag: string } | { kind: "video"; id: VideoKey; tag: string };
type Filter = "all" | "courts" | "gear" | "venue" | "video";

const ITEMS: Item[] = [
  { kind: "image", id: "court-wide", tag: IMAGE_META["court-wide"].tag },
  { kind: "video", id: "enter", tag: VIDEO_META.enter.tag },
  { kind: "image", id: "gear-top", tag: IMAGE_META["gear-top"].tag },
  { kind: "image", id: "court-windows", tag: IMAGE_META["court-windows"].tag },
  { kind: "video", id: "orbit", tag: VIDEO_META.orbit.tag },
  { kind: "image", id: "court-baseline", tag: IMAGE_META["court-baseline"].tag },
  { kind: "image", id: "exterior", tag: IMAGE_META.exterior.tag },
  { kind: "video", id: "gear", tag: VIDEO_META.gear.tag },
  { kind: "image", id: "court-chase", tag: IMAGE_META["court-chase"].tag },
  { kind: "video", id: "pan", tag: VIDEO_META.pan.tag },
  { kind: "image", id: "court-side", tag: IMAGE_META["court-side"].tag },
  { kind: "video", id: "court", tag: VIDEO_META.court.tag },
];

function Lightbox({
  items,
  index,
  onClose,
  onMove,
}: {
  items: Item[];
  index: number;
  onClose: () => void;
  onMove: (i: number) => void;
}) {
  const { t, lang } = useCopy();
  const ref = useRef<HTMLDialogElement>(null);
  const startX = useRef<number | null>(null);
  const item = items[index]!;

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    // Hold the page still behind the viewer (smooth scroll would otherwise keep moving it).
    window.dispatchEvent(new Event("siu:scroll-lock"));
    return () => {
      d?.close();
      window.dispatchEvent(new Event("siu:scroll-unlock"));
    };
  }, []);

  const move = (step: number) => onMove((index + step + items.length) % items.length);
  const alt = item.kind === "image" ? IMAGE_META[item.id].alt[lang] : VIDEO_META[item.id].alt[lang];

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={onClose}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") move(1);
        if (e.key === "ArrowLeft") move(-1);
      }}
      onPointerDown={(e) => (startX.current = e.clientX)}
      onPointerUp={(e) => {
        if (startX.current == null) return;
        const dx = e.clientX - startX.current;
        startX.current = null;
        if (Math.abs(dx) > 60) move(dx < 0 ? 1 : -1);
      }}
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-transparent p-0 text-chalk backdrop:bg-night/95"
      aria-label={alt}
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between px-4 py-3 sm:px-6">
          <p className="text-sm text-fog">{t.gallery.counter(index + 1, items.length)}</p>
          <button
            type="button"
            onClick={onClose}
            className="grid size-11 place-items-center rounded-full border border-line hover:border-lime hover:text-lime"
            aria-label={t.gallery.close}
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="relative flex flex-1 items-center justify-center px-2 sm:px-16">
          {item.kind === "image" ? (
            <Picture
              key={item.id}
              id={item.id}
              sizes="100vw"
              className="contents"
              imgClassName="rise-in max-h-[78dvh] w-auto max-w-full rounded-xl object-contain"
            />
          ) : (
            <video
              key={item.id}
              className="rise-in max-h-[78dvh] w-full max-w-5xl rounded-xl"
              src={videoSrc(item.id, window.innerWidth < 768)}
              poster={videoPoster(item.id, window.innerWidth >= 768)}
              controls
              autoPlay
              muted
              loop
              playsInline
              aria-label={alt}
            />
          )}
          <button
            type="button"
            onClick={() => move(-1)}
            className="absolute left-2 grid size-12 place-items-center rounded-full border border-line bg-night/70 hover:border-lime hover:text-lime sm:left-4"
            aria-label={t.gallery.prev}
          >
            <ChevronLeft className="size-6" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => move(1)}
            className="absolute right-2 grid size-12 place-items-center rounded-full border border-line bg-night/70 hover:border-lime hover:text-lime sm:right-4"
            aria-label={t.gallery.next}
          >
            <ChevronRight className="size-6" aria-hidden />
          </button>
        </div>
        <p className="px-6 py-4 text-center text-sm text-mist">{alt}</p>
      </div>
    </dialog>
  );
}

export function GalleryPage() {
  const { t, lang } = useCopy();
  usePageMeta(t.gallery.metaTitle, t.gallery.metaDescription);
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<number | null>(null);
  const items = useMemo(
    () => ITEMS.filter((i) => filter === "all" || (filter === "video" ? i.kind === "video" : i.tag === filter)),
    [filter],
  );
  const filters: Filter[] = ["all", "courts", "gear", "venue", "video"];

  return (
    <>
      <PageHero kicker={t.gallery.kicker} title={[t.gallery.title]} body={t.gallery.body} />
      <section className="bg-night py-12 sm:py-16">
        <Container>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t.gallery.kicker}>
            {filters.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                className={clsx(
                  "min-h-10 rounded-full border px-4 text-sm font-semibold transition",
                  filter === f ? "border-lime bg-lime text-night" : "border-line text-mist hover:text-chalk",
                )}
              >
                {t.gallery.filters[f]}
              </button>
            ))}
          </div>
          <ul className="mt-8 columns-1 gap-4 sm:columns-2 lg:columns-3">
            {items.map((item, i) => (
              <Reveal as="li" key={`${item.kind}-${item.id}`} delay={(i % 3) * 70} className="mb-4 break-inside-avoid">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(i);
                    track("gallery_open", { kind: item.kind });
                  }}
                  className="group relative block w-full overflow-hidden rounded-2xl border border-line/60"
                >
                  {item.kind === "image" ? (
                    <Picture
                      id={item.id}
                      sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                      imgClassName="w-full transition-transform duration-700 group-hover:scale-105"
                    />
                  ) : (
                    <>
                      <img
                        src={videoPoster(item.id, false)}
                        alt={VIDEO_META[item.id].alt[lang]}
                        loading="lazy"
                        decoding="async"
                        width={640}
                        height={360}
                        className="aspect-video w-full object-cover transition-transform duration-700 group-hover:scale-105"
                      />
                      <span className="absolute inset-0 grid place-items-center">
                        <span className="grid size-14 place-items-center rounded-full bg-lime text-night shadow-[0_0_40px_rgb(199_243_23/0.5)]">
                          <Play className="ml-0.5 size-6" aria-hidden />
                        </span>
                      </span>
                      <span className="absolute left-3 top-3 rounded-full bg-night/75 px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-lime">
                        {t.gallery.video}
                      </span>
                    </>
                  )}
                </button>
              </Reveal>
            ))}
          </ul>
          <p className="mt-6 text-sm text-fog">{t.common.realMedia}</p>
        </Container>
      </section>
      {open != null ? <Lightbox items={items} index={open} onClose={() => setOpen(null)} onMove={setOpen} /> : null}
    </>
  );
}

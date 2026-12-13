import clsx from "clsx";
import { ArrowLeft, ArrowRight, Info, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useState } from "react";
import { Link } from "react-router";
import { track } from "../analytics";
import type { Copy } from "../copy.en";
import { useCopy } from "../i18n";
import type { ImageKey, VideoKey } from "../media";
import { usePageMeta } from "../seo";
import { Container, Kicker, Reveal } from "../ui/bits";
import { ctaPrimary } from "../ui/cta";
import { LoopVideo, Picture } from "../ui/media";

type StopKey = keyof Copy["tour"]["stops"];
type SpotKey = keyof Copy["tour"]["spots"];

interface Stop {
  key: StopKey;
  image?: ImageKey;
  video?: VideoKey;
  /** Hotspots in fractions of the picture's width and height. */
  spots: { key: SpotKey; x: number; y: number }[];
}

/**
 * Scenes of the walkthrough, in walking order. Real photos and video only. When 360° panoramas are captured
 * (see TOUR_CAPTURE_GUIDE.md), each stop gains a `panorama` and the viewer switches to a 360° view.
 */
export const STOPS: Stop[] = [
  {
    key: "arrive",
    image: "exterior",
    spots: [
      { key: "sign", x: 0.56, y: 0.4 },
      { key: "door", x: 0.57, y: 0.74 },
    ],
  },
  {
    key: "hall",
    image: "court-windows",
    spots: [
      { key: "windows", x: 0.24, y: 0.31 },
      { key: "surface", x: 0.5, y: 0.7 },
      { key: "netting", x: 0.93, y: 0.55 },
    ],
  },
  {
    key: "court",
    image: "court-wide",
    spots: [
      { key: "kitchen", x: 0.4, y: 0.56 },
      { key: "banners", x: 0.85, y: 0.42 },
    ],
  },
  {
    key: "gear",
    image: "gear-top",
    spots: [
      { key: "paddles", x: 0.62, y: 0.38 },
      { key: "ball", x: 0.5, y: 0.63 },
    ],
  },
  { key: "walk", video: "enter", spots: [] },
];

export function TourPage() {
  const { t } = useCopy();
  usePageMeta(t.tour.metaTitle, t.tour.metaDescription);
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState<SpotKey | null>(null);
  const stop = STOPS[index]!;

  useEffect(() => setOpen(null), [index]);
  const go = (next: number) => {
    const i = (next + STOPS.length) % STOPS.length;
    setIndex(i);
    track("tour_stop", { stop: STOPS[i]!.key });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowRight") go(index + 1);
    else if (e.key === "ArrowLeft") go(index - 1);
    else if (e.key === "Escape") setOpen(null);
  };

  const copy = t.tour.stops[stop.key];
  return (
    <>
      <section className="relative bg-night pt-24 sm:pt-32">
        <Container>
          <Reveal className="flex flex-col justify-between gap-6 pb-8 lg:flex-row lg:items-end">
            <div>
              <Kicker>{t.tour.kicker}</Kicker>
              <h1 className="display-xl mt-4 text-[12vw] sm:text-7xl lg:text-8xl">{t.tour.title}</h1>
              <p className="mt-5 max-w-2xl text-lg text-mist">{t.tour.body}</p>
            </div>
            <p className="flex max-w-sm items-start gap-2 rounded-2xl border border-line/60 bg-court px-4 py-3 text-sm text-mist">
              <Info className="mt-0.5 size-4 shrink-0 text-electric" aria-hidden /> {t.tour.honest}
            </p>
          </Reveal>
        </Container>

        <div
          className="relative mx-auto max-w-[1600px] outline-none sm:px-6"
          tabIndex={0}
          onKeyDown={onKey}
          role="region"
          aria-roledescription="carousel"
          aria-label={t.tour.title}
        >
          <div className="relative overflow-hidden border-y border-line/60 bg-court sm:mx-auto sm:max-w-[min(100%,100vh)] sm:rounded-[2rem] sm:border">
            <div key={stop.key} className="rise-in">
              {stop.video ? (
                <div className="relative aspect-[3/4] sm:aspect-[16/9]">
                  <LoopVideo id={stop.video} className="absolute inset-0 size-full" decorative={false} pauseButton />
                </div>
              ) : (
                // Narrow screens scroll the photo sideways: drag or swipe to look around.
                <div className="overflow-x-auto overscroll-x-contain [scrollbar-width:none] sm:overflow-visible">
                  <div className="relative h-[68svh] w-max sm:h-auto sm:w-full">
                    <Picture
                      id={stop.image!}
                      priority={index === 0}
                      sizes="(min-width: 640px) 100vw, 160vw"
                      imgClassName="h-full w-auto max-w-none sm:h-auto sm:w-full"
                    />
                    {stop.spots.map((s) => {
                      const spot = t.tour.spots[s.key];
                      const isOpen = open === s.key;
                      return (
                        <div key={s.key} className="absolute z-10" style={{ left: `${s.x * 100}%`, top: `${s.y * 100}%` }}>
                          <button
                            type="button"
                            className="hotspot relative"
                            aria-expanded={isOpen}
                            aria-label={spot.title}
                            onClick={() => {
                              setOpen(isOpen ? null : s.key);
                              track("tour_hotspot", { spot: s.key });
                            }}
                          />
                          {isOpen ? (
                            <div
                              className={clsx(
                                "rise-in absolute top-6 z-20 w-64 rounded-2xl border border-lime/40 bg-night/95 p-4 text-left shadow-2xl backdrop-blur",
                                s.x > 0.6 ? "right-0" : "left-0",
                                s.y > 0.6 && "bottom-6 top-auto",
                              )}
                              role="note"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <p className="font-bold text-lime">{spot.title}</p>
                                <button
                                  type="button"
                                  onClick={() => setOpen(null)}
                                  aria-label={t.gallery.close}
                                  className="text-fog hover:text-chalk"
                                >
                                  <X className="size-4" aria-hidden />
                                </button>
                              </div>
                              <p className="mt-1 text-sm text-mist">{spot.body}</p>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-night/95 via-night/60 to-transparent px-5 pb-5 pt-20 sm:px-8 sm:pb-8">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-lime">
                {t.tour.stopOf(index + 1, STOPS.length)}
              </p>
              <h2 className="display-xl mt-2 text-5xl sm:text-6xl">{copy.title}</h2>
              <p className="mt-2 max-w-xl text-mist">{copy.body}</p>
              {stop.image ? <p className="mt-3 text-xs text-fog sm:hidden">{t.tour.drag} →</p> : null}
            </div>
            <div className="absolute right-4 top-4 flex gap-2 sm:right-6 sm:top-6">
              <button
                type="button"
                onClick={() => go(index - 1)}
                className="grid size-11 place-items-center rounded-full border border-chalk/25 bg-night/70 backdrop-blur hover:border-lime hover:text-lime"
                aria-label={t.tour.prev}
              >
                <ArrowLeft className="size-5" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => go(index + 1)}
                className="grid size-11 place-items-center rounded-full border border-chalk/25 bg-night/70 backdrop-blur hover:border-lime hover:text-lime"
                aria-label={t.tour.next}
              >
                <ArrowRight className="size-5" aria-hidden />
              </button>
            </div>
          </div>

          <ol className="mt-4 flex gap-3 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:mx-auto sm:max-w-[min(100%,100vh)] sm:px-0">
            {STOPS.map((s, i) => (
              <li key={s.key} className="shrink-0">
                <button
                  type="button"
                  onClick={() => go(i)}
                  aria-current={i === index ? "step" : undefined}
                  className={clsx(
                    "flex min-h-12 items-center gap-3 rounded-full border px-4 text-sm font-semibold transition",
                    i === index
                      ? "border-lime bg-lime text-night"
                      : "border-line text-mist hover:border-chalk/40 hover:text-chalk",
                  )}
                >
                  <span className="scoreboard text-lg">{String(i + 1).padStart(2, "0")}</span>
                  {t.tour.stops[s.key].title}
                </button>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="bg-night py-20 text-center">
        <Container>
          <Link to="/book" className={ctaPrimary} onClick={() => track("book_click", { from: "tour" })}>
            {t.common.bookCourt} <ArrowRight className="size-5" aria-hidden />
          </Link>
        </Container>
      </section>
    </>
  );
}

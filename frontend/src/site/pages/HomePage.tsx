import clsx from "clsx";
import { ArrowDown, ArrowRight, ArrowUpRight, Clock } from "lucide-react";
import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { track } from "../analytics";
import { useFacts, useFreeCourts } from "../facts";
import { useCopy } from "../i18n";
import type { ImageKey, VideoKey } from "../media";
import { usePageMeta } from "../seo";
import { AddressBlock, Container, ContactActions, DisplayTitle, Kicker, Marquee, Reveal } from "../ui/bits";
import { CourtPicker } from "../ui/CourtPicker";
import { ctaGhost, ctaPrimary, textLink } from "../ui/cta";
import { HeroStill } from "../ui/HeroStill";
import { Preloader, scrollToY } from "../ui/motion";
import type { Arena, Tier } from "../three/arena";
import { liveTier } from "../three/capability";
import { usePrefersReducedMotion, useScrollProgress } from "../ui/hooks";
import { LoopVideo, Picture } from "../ui/media";

/** Court lines in perspective, seen from the baseline: the stage floor under the hero. */
function CourtFloor() {
  // Projection: near baseline z=0 → y=400, far baseline z=44 → y=30, camera distance 14 ft.
  const y = (z: number) => 30 + (370 * (14 / (z + 14) - 14 / 58)) / (1 - 14 / 58);
  const x = (z: number, side: -1 | 1, k = 1) => 500 + side * k * ((400 * 14) / (z + 14));
  const h = (z: number, k = 1) => `M${x(z, -1, k)} ${y(z)} L${x(z, 1, k)} ${y(z)}`;
  return (
    <svg
      className="court-floor absolute inset-x-0 bottom-0 -z-10 h-[42vh] w-full"
      viewBox="0 0 1000 400"
      preserveAspectRatio="none"
      aria-hidden
    >
      <g stroke="rgb(199 243 23 / 0.4)" strokeWidth="1.4" fill="none" vectorEffect="non-scaling-stroke">
        <path
          d={`M${x(0, -1)} 400 L${x(44, -1)} ${y(44)} L${x(44, 1)} ${y(44)} L${x(0, 1)} 400`}
          vectorEffect="non-scaling-stroke"
        />
        <path d={h(15)} vectorEffect="non-scaling-stroke" />
        <path d={h(29)} vectorEffect="non-scaling-stroke" />
        <path d={`M500 400 L500 ${y(15)} M500 ${y(29)} L500 ${y(44)}`} vectorEffect="non-scaling-stroke" />
      </g>
      <path d={h(22, 1.1)} stroke="rgb(45 140 255 / 0.7)" strokeWidth="3" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function LiveChip() {
  const { t } = useCopy();
  const f = useFreeCourts();
  if (!f.ready || !f.total) return null;
  const text = f.closed ? t.home.closedNow : f.free > 0 ? t.home.freeNow(f.free) : t.home.allBusy;
  return (
    <a
      href="#live"
      className="hero-line mt-8 inline-flex items-center gap-2.5 [@media(max-height:720px)]:mt-4 self-start rounded-full border border-line/80 bg-night/60 px-4 py-2 text-sm font-semibold text-chalk backdrop-blur transition hover:border-lime"
      style={{ animationDelay: "760ms" }}
    >
      <span className={clsx("size-2 rounded-full", f.free > 0 ? "pulse-available bg-lime" : "bg-warn")} aria-hidden />
      <span className="text-fog">{t.common.live}</span> {text}
    </a>
  );
}

// The still render is square: in short windows it is sized by height and kept below the header (80px), so it never
// rises behind the navigation.
const HERO_STILL_POSITION =
  "pointer-events-none absolute -right-[3vw] top-14 w-[86vw] sm:-right-[8vw] sm:top-10 sm:w-[min(78vw,calc(100svh-5rem))] lg:-right-[1vw] lg:top-[calc(50%+2.5rem)] lg:w-[min(52vw,880px,calc(100svh-7rem))] lg:-translate-y-1/2";

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function HeroCopy({ onExplore }: { onExplore?: (e: MouseEvent<HTMLAnchorElement>) => void }) {
  const { t } = useCopy();
  return (
    <>
      <p className="kicker hero-line">{t.home.heroKicker}</p>
      <h1
        id="hero-title"
        className="display-xl mt-5 text-[min(12.4vw,12.5svh)] sm:text-[min(9.6vw,12.5svh)] lg:text-[min(6vw,7rem,12.5svh)] [@media(max-height:720px)]:mt-3"
      >
        {t.home.heroLines.map((line, i) => (
          <span
            key={line}
            className={clsx("hero-line block", i === 1 && "text-lime", i === 2 && "text-stroke")}
            style={{ animationDelay: `${140 + i * 120}ms` }}
          >
            {line}
          </span>
        ))}
      </h1>
      <p
        className="hero-line mt-6 max-w-md text-lg text-mist sm:text-xl [@media(max-height:720px)]:mt-4 [@media(max-height:480px)]:hidden"
        style={{ animationDelay: "520ms" }}
      >
        {t.home.heroSub}
      </p>
      <div
        className="hero-line mt-8 flex flex-col gap-3 sm:flex-row [@media(max-height:720px)]:mt-5"
        style={{ animationDelay: "640ms" }}
      >
        <Link
          to="/book"
          className={ctaPrimary}
          data-magnetic
          onClick={() => track("hero_cta", { cta: "book" })}
        >
          {t.home.ctaBook} <ArrowRight className="size-5" aria-hidden />
        </Link>
        <a
          href="#experience"
          className={ctaGhost}
          data-magnetic
          onClick={(e) => {
            track("hero_cta", { cta: "explore" });
            onExplore?.(e);
          }}
        >
          {t.home.ctaExplore}
        </a>
      </div>
      <LiveChip />
    </>
  );
}

function ScrollCue({ hidden }: { hidden?: boolean }) {
  const { t } = useCopy();
  return (
    <a
      href="#experience"
      className={clsx(
        "absolute bottom-5 left-1/2 z-10 hidden -translate-x-1/2 flex-col items-center gap-1 text-xs font-semibold uppercase tracking-[0.3em] text-fog transition-opacity duration-500 lg:[@media(min-height:760px)]:flex",
        hidden && "opacity-0",
      )}
      aria-hidden
      tabIndex={-1}
    >
      {t.home.scroll}
      <ArrowDown className="scroll-cue size-4" aria-hidden />
    </a>
  );
}

/** Phones without a capable GPU, reduced motion, data saver: the still render, no pinned scroll. */
function StillHero() {
  return (
    <section className="relative isolate flex min-h-[100svh] flex-col overflow-hidden bg-night" aria-labelledby="hero-title">
      <div className="hero-beams -z-10" aria-hidden />
      <CourtFloor />
      <div className="grain pointer-events-none absolute inset-0 -z-10" aria-hidden />
      <HeroStill className={HERO_STILL_POSITION} />
      <div className="relative z-10 mx-auto flex w-full max-w-7xl flex-1 flex-col justify-end px-4 pb-16 pt-28 sm:px-6 lg:justify-center lg:pb-20 [@media(max-height:720px)]:pt-24 lg:[@media(max-height:720px)]:pb-10 [@media(max-height:480px)]:pb-6 lg:[@media(max-height:480px)]:pb-6">
        <HeroCopy />
      </div>
      <ScrollCue />
    </section>
  );
}

/**
 * The 3D story: a pinned, full-screen arena. Scrolling moves one camera from the paddle close-up, out over both
 * courts as the floodlights come on, along the ball's serve, and down to the net, where the real footage follows.
 */
/** `onFail`: the 3D could not start (chunk failed to load, no context); the page switches to the still hero. */
function CinematicHero({ tier, onFail }: { tier: Tier; onFail: () => void }) {
  const { t } = useCopy();
  const facts = useFacts();
  const section = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const arena = useRef<Arena | null>(null);
  const [ready, setReady] = useState(false);
  const p = useScrollProgress(section, "pin");

  useEffect(() => {
    const el = canvas.current;
    const sec = section.current;
    if (!el || !sec) return;
    let cancelled = false;
    let inView = true;
    const progress = () => {
      const r = sec.getBoundingClientRect();
      return Math.max(0, Math.min(1, -r.top / Math.max(1, r.height - window.innerHeight)));
    };
    const boot = () => {
      window.dispatchEvent(new Event("siu:3d-loading"));
      import("../three/arena")
        .then(({ createArena }) =>
          createArena(el, {
            tier,
            logoUrl: "/brand/smash-it-up-logo.webp",
            onReady: () => {
              if (cancelled) return;
              setReady(true);
              window.dispatchEvent(new Event("siu:3d-ready"));
            },
            // GPU context lost (driver reset, phone under memory pressure): show the still until it comes back.
            onLost: () => !cancelled && setReady(false),
          }),
        )
        .then((a) => {
          if (cancelled) return a.dispose();
          arena.current = a;
          a.setProgress(progress());
          a.setActive(inView && !document.hidden);
          if (import.meta.env.DEV) (window as unknown as { __siuArena?: Arena }).__siuArena = a;
        })
        .catch(() => {
          window.dispatchEvent(new Event("siu:3d-ready"));
          if (!cancelled) onFail();
        });
    };
    if (document.readyState === "complete") boot();
    else window.addEventListener("load", boot, { once: true });

    let frame = 0;
    const onScroll = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          arena.current?.setProgress(progress());
        });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    const io = new IntersectionObserver((entries) => {
      inView = Boolean(entries[0]?.isIntersecting);
      arena.current?.setActive(inView && !document.hidden);
    });
    io.observe(sec);
    const onVisibility = () => arena.current?.setActive(inView && !document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    // A new viewport height changes the scroll progress too: keep the camera in step with the captions.
    const ro = new ResizeObserver(() => {
      arena.current?.resize();
      arena.current?.setProgress(progress());
    });
    ro.observe(el);
    const onMove = (e: PointerEvent) =>
      arena.current?.setPointer((e.clientX / window.innerWidth - 0.5) * 2, (e.clientY / window.innerHeight - 0.5) * 2);
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      cancelled = true;
      window.removeEventListener("load", boot);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("visibilitychange", onVisibility);
      if (frame) cancelAnimationFrame(frame);
      io.disconnect();
      ro.disconnect();
      arena.current?.dispose();
      arena.current = null;
    };
  }, [tier]);

  const heroOut = smoothstep(0.015, 0.12, p);
  const dim = 0.55 * smoothstep(0.88, 1, p);
  const scrim = smoothstep(0.2, 0.3, p);
  const captions = t.home.captions(facts.courts);
  const windows: [number, number][] = [
    [0.3, 0.52],
    [0.56, 0.76],
    [0.8, 1.2], // stays on: the next section pushes it away
  ];
  const explore = (e: MouseEvent<HTMLAnchorElement>) => {
    const sec = section.current;
    if (!sec) return;
    e.preventDefault();
    e.stopPropagation(); // smooth scroll would otherwise follow the #experience link instead
    scrollToY(sec.offsetTop + 0.45 * (sec.offsetHeight - window.innerHeight));
  };

  return (
    <section ref={section} data-pinned-hero className="relative h-[360vh] bg-night" aria-labelledby="hero-title">
      <div className="sticky top-0 h-[100svh] overflow-hidden">
        <div className={clsx("absolute inset-0 transition-opacity duration-1000", ready ? "opacity-0" : "opacity-100")} aria-hidden>
          <div className="hero-beams" />
          <CourtFloor />
          <HeroStill className={HERO_STILL_POSITION} />
        </div>
        <canvas
          ref={canvas}
          className={clsx("absolute inset-0 size-full transition-opacity duration-1000", !ready && "opacity-0")}
          style={ready ? { opacity: 1 - dim } : undefined}
          aria-hidden
        />
        <div
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-night/90 via-night/10 to-transparent lg:bg-gradient-to-r lg:from-night/85 lg:via-night/25"
          style={{ opacity: 1 - heroOut }}
          aria-hidden
        />
        {/* Keeps the captions readable over bright court. */}
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[60%] bg-gradient-to-t from-night/85 via-night/35 to-transparent"
          style={{ opacity: scrim }}
          aria-hidden
        />
        <div className="grain pointer-events-none absolute inset-0" aria-hidden />

        <div
          className={clsx(
            "relative z-10 mx-auto flex h-full w-full max-w-7xl flex-col justify-end px-4 pb-16 pt-28 sm:px-6 lg:justify-center lg:pb-20 [@media(max-height:720px)]:pt-24 lg:[@media(max-height:720px)]:pb-10 [@media(max-height:480px)]:pb-6 lg:[@media(max-height:480px)]:pb-6",
            heroOut > 0.9 && "pointer-events-none",
          )}
          style={{ opacity: 1 - heroOut, transform: `translate3d(0, ${-heroOut * 80}px, 0)` }}
          inert={heroOut > 0.9}
        >
          <HeroCopy onExplore={explore} />
        </div>

        {captions.map((caption, i) => {
          const [a, b] = windows[i]!;
          const vis = smoothstep(a, a + 0.05, p) * (1 - smoothstep(b - 0.05, b, p));
          return (
            <div
              key={caption}
              className="pointer-events-none absolute inset-x-0 bottom-[12vh] z-10 mx-auto max-w-7xl px-4 sm:px-6"
              style={{ opacity: vis, transform: `translate3d(0, ${(1 - vis) * 36}px, 0)` }}
              aria-hidden
            >
              <p className="kicker">{`0${i + 1}`} · Smash It Up</p>
              <p className="display-xl mt-3 text-[15vw] sm:text-8xl lg:text-[9.5rem]">{caption}</p>
            </div>
          );
        })}

        <div className="absolute right-5 top-1/2 z-10 hidden h-44 w-px -translate-y-1/2 bg-chalk/15 sm:block" aria-hidden>
          <div className="h-full origin-top bg-lime" style={{ transform: `scaleY(${p})` }} />
        </div>
        <ScrollCue hidden={p > 0.02} />
      </div>
    </section>
  );
}

function MarqueeBand() {
  const { t } = useCopy();
  const facts = useFacts();
  return (
    <div className="relative z-10 -my-px overflow-hidden bg-night py-6" aria-hidden>
      <Marquee
        items={t.home.marquee(facts)}
        className="-rotate-1 bg-lime py-3 text-night shadow-[0_0_60px_rgb(199_243_23/0.25)]"
      />
    </div>
  );
}

function EnterScene() {
  const { t } = useCopy();
  const facts = useFacts();
  const ref = useRef<HTMLElement>(null);
  const p = useScrollProgress(ref, "pin");
  const reduced = usePrefersReducedMotion();
  const active = reduced ? 2 : Math.min(2, Math.floor(p * 3.3));
  return (
    <section
      ref={ref}
      id="experience"
      className={clsx("relative bg-night", !reduced && "h-[250vh]")}
      aria-labelledby="enter-title"
    >
      <div className={clsx("relative h-[100svh] overflow-hidden", !reduced && "sticky top-0")}>
        <LoopVideo id="enter" className="absolute inset-0 size-full" pauseButton />
        <div className="absolute inset-0 bg-gradient-to-t from-night via-night/55 to-night/30" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgb(5_11_20/0.75))]" />
        <div className="relative z-10 mx-auto flex h-full max-w-7xl flex-col justify-end px-4 pb-14 sm:px-6 sm:pb-20">
          <Kicker>{t.home.enterKicker}</Kicker>
          <h2 id="enter-title" className="display-xl mt-4 text-[13vw] sm:text-8xl lg:text-[8.5rem]">
            {t.home.enterLines.map((line, i) => (
              <span
                key={line}
                className={clsx(
                  "block transition-[opacity,transform,color] duration-700",
                  i <= active ? "translate-y-0 opacity-100" : "translate-y-4 opacity-15",
                  i === active && !reduced && "text-lime",
                )}
              >
                {line}
              </span>
            ))}
          </h2>
          <p className="mt-6 max-w-xl text-lg text-chalk/85">{t.home.enterBody(facts)}</p>
          <div className="mt-8 flex items-center gap-4">
            <span className="text-xs font-semibold uppercase tracking-[0.2em] text-fog">{t.common.realMedia}</span>
            <div className="h-px flex-1 bg-line/70">
              <div
                className="h-px origin-left bg-lime transition-transform duration-150"
                style={{ transform: `scaleX(${reduced ? 1 : p})` }}
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function ExperienceRow({
  index,
  video,
  tag,
  title,
  body,
  meta,
  note,
  cta,
  flip,
}: {
  index: string;
  video: VideoKey;
  tag: string;
  title: string;
  body: string;
  meta: string;
  note?: string;
  cta: ReactNode;
  flip?: boolean;
}) {
  return (
    <div className="grid items-center gap-8 lg:grid-cols-12 lg:gap-12">
      <Reveal
        variant="mask"
        className={clsx(
          "group relative overflow-hidden rounded-[2rem] border border-line/60 lg:col-span-7",
          flip && "lg:order-2",
        )}
      >
        <div className="relative aspect-[16/11] sm:aspect-[16/10]">
          <LoopVideo
            id={video}
            className="absolute inset-0 size-full transition-transform duration-[1.6s] ease-out group-hover:scale-[1.04]"
          />
        </div>
        <div className="absolute inset-0 bg-gradient-to-t from-night/70 via-transparent to-transparent" />
        <span className="absolute left-5 top-5 rounded-full bg-night/70 px-3 py-1 text-xs font-bold uppercase tracking-widest text-lime backdrop-blur">
          {tag}
        </span>
        <span className="display-xl text-stroke absolute bottom-3 right-5 text-8xl sm:text-9xl" aria-hidden>
          {index}
        </span>
      </Reveal>
      <Reveal delay={150} className={clsx("lg:col-span-5", flip && "lg:order-1")}>
        <h3 className="display-xl text-5xl sm:text-6xl">{title}</h3>
        <p className="mt-5 text-lg text-mist">{body}</p>
        <p className="scoreboard mt-6 text-3xl text-lime">{meta}</p>
        {note ? <p className="mt-1 text-sm text-fog">{note}</p> : null}
        <div className="mt-7">{cta}</div>
      </Reveal>
    </div>
  );
}

function Experiences() {
  const { t } = useCopy();
  const f = useFacts();
  return (
    <section className="relative bg-night py-24 sm:py-36" aria-labelledby="exp-title">
      <Container>
        <Reveal>
          <Kicker>{t.home.expKicker}</Kicker>
          <DisplayTitle id="exp-title" lines={[t.home.expTitle]} className="mt-4 max-w-4xl text-5xl sm:text-7xl" />
        </Reveal>
        <div className="mt-16 grid gap-20 lg:gap-28">
          <ExperienceRow
            index="01"
            video="court"
            tag={t.home.courtTag}
            title={t.home.courtTitle}
            body={t.home.courtBody(f)}
            meta={t.pricing.hourly(f) ?? t.common.askDesk}
            cta={
              <Link to="/book" className={ctaPrimary} data-magnetic onClick={() => track("book_click", { from: "experience" })}>
                {t.common.bookCourt} <ArrowRight className="size-5" aria-hidden />
              </Link>
            }
          />
          <ExperienceRow
            flip
            index="02"
            video="gear"
            tag={t.home.gearTag}
            title={t.home.gearTitle}
            body={t.home.gearBody}
            meta={t.play.gearPrice(f)}
            note={t.common.indicative}
            cta={
              <Link to="/play#gear" className={ctaGhost}>
                {t.home.gearCta}
              </Link>
            }
          />
        </div>
      </Container>
    </section>
  );
}

function LiveCourts() {
  const { t } = useCopy();
  const f = useFacts();
  const steps = f.online ? t.home.stepsOnline : t.home.stepsRequest;
  return (
    <section
      id="live"
      className="relative overflow-hidden border-y border-line/50 bg-court py-24 sm:py-32"
      aria-labelledby="live-title"
    >
      <div className="hero-beams opacity-60" aria-hidden />
      <Container className="relative grid gap-14 lg:grid-cols-[1fr_1.05fr] lg:items-center">
        <Reveal>
          <Kicker>{t.home.liveKicker}</Kicker>
          <DisplayTitle id="live-title" lines={[t.home.liveTitle]} className="mt-4 text-5xl sm:text-7xl" />
          <p className="mt-4 text-lg text-mist">
            {t.home.liveBody} {t.status.updates}.
          </p>
          <h3 className="mt-12 text-xl font-bold">{t.home.howTitle}</h3>
          <ol className="mt-5 grid gap-5">
            {steps.map((s, i) => (
              <li key={s.title} className="flex gap-5">
                <span className="scoreboard w-8 shrink-0 text-4xl leading-none text-lime" aria-hidden>
                  {i + 1}
                </span>
                <div>
                  <p className="text-lg font-bold">{s.title}</p>
                  <p className="text-mist">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-10 flex flex-col gap-3 sm:flex-row">
            <Link to="/book" className={ctaPrimary} data-magnetic onClick={() => track("book_click", { from: "live" })}>
              {t.common.bookCourt}
            </Link>
            <Link to="/book" className={ctaGhost}>
              {t.home.seeAll}
            </Link>
          </div>
        </Reveal>
        <Reveal delay={120}>
          <div className="rounded-[2rem] border border-line/60 bg-night/70 p-4 shadow-[0_40px_120px_-40px_rgb(45_140_255/0.45)] sm:p-8">
            <CourtPicker />
          </div>
        </Reveal>
      </Container>
    </section>
  );
}

const STRIP: ImageKey[] = ["court-wide", "gear-top", "court-baseline", "court-chase"];

function Explore() {
  const { t } = useCopy();
  return (
    <section className="relative bg-night py-24 sm:py-36" aria-labelledby="explore-title">
      <Container>
        <Reveal className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
          <div>
            <Kicker>{t.home.exploreKicker}</Kicker>
            <DisplayTitle id="explore-title" lines={[t.home.exploreTitle]} className="mt-4 max-w-3xl text-5xl sm:text-7xl" />
            <p className="mt-5 max-w-xl text-lg text-mist">{t.home.exploreBody}</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link to="/tour" className={ctaPrimary}>
              {t.home.tourCta} <ArrowRight className="size-5" aria-hidden />
            </Link>
            <Link to="/gallery" className={ctaGhost}>
              {t.home.galleryCta}
            </Link>
          </div>
        </Reveal>
        <Reveal delay={100} variant="mask" className="mt-14 overflow-hidden rounded-[2rem]">
          <Link to="/tour" data-cursor={t.cursor.view} className="group relative block overflow-hidden rounded-[2rem] border border-line/60">
            <Picture
              id="court-windows"
              sizes="(min-width: 1280px) 1216px, 100vw"
              imgClassName="aspect-[16/9] w-full object-cover transition-transform duration-[1.6s] ease-out group-hover:scale-[1.03]"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-night/75 via-night/10 to-transparent" />
            <span className="hotspot left-[25%] top-[32%]" aria-hidden />
            <span className="hotspot left-[47%] top-[66%]" aria-hidden />
            <span className="hotspot left-[92%] top-[52%]" aria-hidden />
            <span className="absolute bottom-5 left-5 inline-flex items-center gap-2 rounded-full bg-night/75 px-4 py-2 text-sm font-bold uppercase tracking-wider text-chalk backdrop-blur sm:bottom-8 sm:left-8">
              {t.home.tourCta} <ArrowUpRight className="size-4 text-lime" aria-hidden />
            </span>
          </Link>
        </Reveal>
        <div className="mt-4 grid grid-cols-2 gap-4 md:grid-cols-4">
          {STRIP.map((id, i) => (
            <Reveal key={id} delay={i * 80}>
              <Link to="/gallery" data-cursor={t.cursor.open} className="group block overflow-hidden rounded-2xl border border-line/60">
                <Picture
                  id={id}
                  sizes="(min-width: 768px) 25vw, 50vw"
                  imgClassName="aspect-square w-full object-cover transition-transform duration-700 group-hover:scale-105"
                />
              </Link>
            </Reveal>
          ))}
        </div>
      </Container>
    </section>
  );
}

function VisitBand() {
  const { t } = useCopy();
  const f = useFacts();
  return (
    <section className="relative border-t border-line/50 bg-court py-24 sm:py-32" aria-labelledby="visit-title">
      <Container className="grid items-center gap-12 lg:grid-cols-2">
        <Reveal variant="mask" className="relative overflow-hidden rounded-[2rem] border border-line/60">
          <Picture id="exterior" sizes="(min-width: 1024px) 50vw, 100vw" imgClassName="aspect-[4/3] w-full object-cover" />
        </Reveal>
        <Reveal delay={100}>
          <Kicker>{t.home.visitKicker}</Kicker>
          <DisplayTitle id="visit-title" lines={[t.home.visitTitle]} className="mt-4 text-5xl sm:text-7xl" />
          <p className="mt-4 text-lg font-semibold text-chalk">{t.home.landmark}</p>
          <AddressBlock lines={f.address} className="mt-6" />
          <p className="mt-4 flex items-center gap-3 text-mist">
            <Clock className="size-5 text-lime" aria-hidden /> {t.common.open(f.hoursText)}
          </p>
          <ContactActions phone={f.phone} address={f.address} className="mt-8" />
          <Link to="/contact" className={clsx(textLink, "mt-8")}>
            {t.nav.visit} <ArrowRight className="size-4" aria-hidden />
          </Link>
        </Reveal>
      </Container>
    </section>
  );
}

function FinalCta() {
  const { t } = useCopy();
  return (
    <section className="relative isolate overflow-hidden bg-night py-28 sm:py-44" aria-labelledby="final-title">
      <LoopVideo id="orbit" className="absolute inset-0 -z-10 size-full opacity-45" />
      <div className="absolute inset-0 -z-10 bg-gradient-to-b from-night via-night/50 to-night" />
      <Container className="text-center">
        <Reveal>
          <DisplayTitle
            id="final-title"
            lines={t.home.finalLines}
            accent={1}
            className="mx-auto text-[17vw] sm:text-[11rem] lg:text-[13rem]"
          />
          <p className="mt-6 text-xl text-mist">{t.home.finalBody}</p>
          <Link
            to="/book"
            className={clsx(ctaPrimary, "mt-10 min-h-15 px-10 text-lg")}
            data-magnetic
            onClick={() => track("book_click", { from: "final" })}
          >
            {t.common.bookSession} <ArrowRight className="size-5" aria-hidden />
          </Link>
        </Reveal>
      </Container>
    </section>
  );
}

function firstVisit(): boolean {
  try {
    return !sessionStorage.getItem("siu.intro");
  } catch {
    return false;
  }
}

export function HomePage() {
  const { t } = useCopy();
  usePageMeta(t.home.metaTitle, t.home.metaDescription);
  const [tier, setTier] = useState(liveTier);
  const [intro, setIntro] = useState(() => Boolean(tier) && firstVisit());
  return (
    <>
      {intro ? <Preloader onDone={() => setIntro(false)} /> : null}
      {tier ? <CinematicHero tier={tier} onFail={() => setTier(null)} /> : <StillHero />}
      <MarqueeBand />
      <EnterScene />
      <Experiences />
      <LiveCourts />
      <Explore />
      <VisitBand />
      <FinalCta />
    </>
  );
}

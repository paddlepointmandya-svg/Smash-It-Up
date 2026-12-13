import clsx from "clsx";
import { ArrowDown, ArrowRight, ArrowUpRight, Clock } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { Link } from "react-router";
import { track } from "../analytics";
import { useFacts, useFreeCourts } from "../facts";
import { useCopy } from "../i18n";
import type { ImageKey, VideoKey } from "../media";
import { usePageMeta } from "../seo";
import { AddressBlock, Container, ContactActions, DisplayTitle, Kicker, Marquee, Reveal } from "../ui/bits";
import { CourtPicker } from "../ui/CourtPicker";
import { ctaGhost, ctaPrimary, textLink } from "../ui/cta";
import { HeroStage } from "../ui/HeroStage";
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
      className="hero-line mt-8 inline-flex items-center gap-2.5 self-start rounded-full border border-line/80 bg-night/60 px-4 py-2 text-sm font-semibold text-chalk backdrop-blur transition hover:border-lime"
      style={{ animationDelay: "760ms" }}
    >
      <span className={clsx("size-2 rounded-full", f.free > 0 ? "pulse-available bg-lime" : "bg-warn")} aria-hidden />
      <span className="text-fog">{t.common.live}</span> {text}
    </a>
  );
}

function Hero() {
  const { t } = useCopy();
  const ref = useRef<HTMLElement>(null);
  const exit = useScrollProgress(ref, "exit");
  return (
    <section
      ref={ref}
      className="relative isolate flex min-h-[100svh] flex-col overflow-hidden bg-night"
      aria-labelledby="hero-title"
    >
      <div className="hero-beams -z-10" aria-hidden />
      <CourtFloor />
      <div className="grain pointer-events-none absolute inset-0 -z-10" aria-hidden />
      <HeroStage
        scrollProgress={exit}
        className="pointer-events-none absolute -right-[3vw] top-14 w-[86vw] sm:-right-[8vw] sm:top-10 sm:w-[78vw] lg:-right-[1vw] lg:top-1/2 lg:w-[min(52vw,880px)] lg:-translate-y-1/2"
      />
      <div className="relative z-10 mx-auto flex w-full max-w-7xl flex-1 flex-col justify-end px-4 pb-16 pt-28 sm:px-6 lg:justify-center lg:pb-20">
        <p className="kicker hero-line">{t.home.heroKicker}</p>
        <h1 id="hero-title" className="display-xl mt-5 text-[12.4vw] sm:text-[9.6vw] lg:text-[min(6vw,7rem)]">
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
        <p className="hero-line mt-6 max-w-md text-lg text-mist sm:text-xl" style={{ animationDelay: "520ms" }}>
          {t.home.heroSub}
        </p>
        <div className="hero-line mt-8 flex flex-col gap-3 sm:flex-row" style={{ animationDelay: "640ms" }}>
          <Link to="/book" className={ctaPrimary} onClick={() => track("hero_cta", { cta: "book" })}>
            {t.home.ctaBook} <ArrowRight className="size-5" aria-hidden />
          </Link>
          <a href="#experience" className={ctaGhost} onClick={() => track("hero_cta", { cta: "explore" })}>
            {t.home.ctaExplore}
          </a>
        </div>
        <LiveChip />
      </div>
      <a
        href="#experience"
        className="absolute bottom-5 left-1/2 hidden -translate-x-1/2 flex-col items-center gap-1 text-xs font-semibold uppercase tracking-[0.3em] text-fog lg:[@media(min-height:760px)]:flex"
        aria-hidden
        tabIndex={-1}
      >
        {t.home.scroll}
        <ArrowDown className="scroll-cue size-4" aria-hidden />
      </a>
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
    <Reveal className="grid items-center gap-8 lg:grid-cols-12 lg:gap-12">
      <div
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
      </div>
      <div className={clsx("lg:col-span-5", flip && "lg:order-1")}>
        <h3 className="display-xl text-5xl sm:text-6xl">{title}</h3>
        <p className="mt-5 text-lg text-mist">{body}</p>
        <p className="scoreboard mt-6 text-3xl text-lime">{meta}</p>
        {note ? <p className="mt-1 text-sm text-fog">{note}</p> : null}
        <div className="mt-7">{cta}</div>
      </div>
    </Reveal>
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
              <Link to="/book" className={ctaPrimary} onClick={() => track("book_click", { from: "experience" })}>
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
            <Link to="/book" className={ctaPrimary} onClick={() => track("book_click", { from: "live" })}>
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
        <Reveal delay={100}>
          <Link to="/tour" className="group relative mt-14 block overflow-hidden rounded-[2rem] border border-line/60">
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
              <Link to="/gallery" className="group block overflow-hidden rounded-2xl border border-line/60">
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
        <Reveal className="relative overflow-hidden rounded-[2rem] border border-line/60">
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
            onClick={() => track("book_click", { from: "final" })}
          >
            {t.common.bookSession} <ArrowRight className="size-5" aria-hidden />
          </Link>
        </Reveal>
      </Container>
    </section>
  );
}

export function HomePage() {
  const { t } = useCopy();
  usePageMeta(t.home.metaTitle, t.home.metaDescription);
  return (
    <>
      <Hero />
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

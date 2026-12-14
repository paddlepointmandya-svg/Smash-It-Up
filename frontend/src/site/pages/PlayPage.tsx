import { ArrowRight, Check } from "lucide-react";
import { Link } from "react-router";
import { track } from "../analytics";
import { useFacts } from "../facts";
import { useCopy } from "../i18n";
import { usePageMeta } from "../seo";
import { Container, DisplayTitle, Kicker, PageHero, Reveal } from "../ui/bits";
import { ctaGhost, ctaPrimary } from "../ui/cta";
import { LoopVideo, Picture } from "../ui/media";

export function PlayPage() {
  const { t } = useCopy();
  const f = useFacts();
  usePageMeta(t.play.metaTitle, t.play.metaDescription);
  const price = t.pricing.hourly(f);

  return (
    <>
      <PageHero
        kicker={t.play.kicker}
        title={t.play.title}
        body={t.play.body(f)}
        media={<LoopVideo id="pan" priority className="absolute inset-0 size-full opacity-70" />}
      >
        <div className="mt-9 flex flex-col gap-3 sm:flex-row">
          <Link to="/book" className={ctaPrimary} onClick={() => track("book_click", { from: "play" })}>
            {t.common.bookCourt} <ArrowRight className="size-5" aria-hidden />
          </Link>
          <a href="#learn" className={ctaGhost}>
            {t.play.learnTitle}
          </a>
        </div>
      </PageHero>

      <section className="bg-night py-20 sm:py-28" aria-labelledby="court-title">
        <Container className="grid items-center gap-12 lg:grid-cols-2">
          <Reveal>
            <Kicker>01</Kicker>
            <DisplayTitle id="court-title" lines={[t.play.courtTitle]} className="mt-3 text-6xl sm:text-7xl" />
            <ul className="mt-8 grid gap-4">
              {t.play.courtPoints(f).map((point) => (
                <li key={point} className="flex items-start gap-3 text-lg">
                  <Check className="mt-1 size-5 shrink-0 text-lime" aria-hidden /> {point}
                </li>
              ))}
            </ul>
            <p className="scoreboard mt-8 text-4xl text-lime">{price ?? t.common.askDesk}</p>
            <Link to="/book" className={`${ctaPrimary} mt-8`}>
              {t.common.bookCourt}
            </Link>
          </Reveal>
          <Reveal delay={120} variant="mask" className="overflow-hidden rounded-[2rem] border border-line/60">
            <Picture
              id="court-baseline"
              sizes="(min-width: 1024px) 50vw, 100vw"
              imgClassName="aspect-[4/3] w-full object-cover"
            />
          </Reveal>
        </Container>
      </section>

      <section id="gear" className="border-y border-line/50 bg-court py-20 sm:py-28" aria-labelledby="gear-title">
        <Container className="grid items-center gap-12 lg:grid-cols-2">
          <Reveal variant="mask" className="relative overflow-hidden rounded-[2rem] border border-line/60 lg:order-2">
            <div className="relative aspect-[4/3]">
              <LoopVideo id="orbit" className="absolute inset-0 size-full" />
            </div>
          </Reveal>
          <Reveal delay={120} className="lg:order-1">
            <Kicker>02</Kicker>
            <DisplayTitle id="gear-title" lines={[t.play.gearTitle]} className="mt-3 text-6xl sm:text-7xl" />
            <p className="mt-6 text-lg text-mist">{t.play.gearBody}</p>
            <p className="scoreboard mt-8 text-4xl text-lime">{t.play.gearPrice(f)}</p>
            <p className="mt-1 text-sm text-fog">{t.common.indicative}</p>
          </Reveal>
        </Container>
      </section>

      <section id="learn" className="bg-night py-20 sm:py-28" aria-labelledby="learn-title">
        <Container>
          <Reveal className="grid gap-8 lg:grid-cols-2 lg:items-end">
            <div>
              <Kicker>03</Kicker>
              <DisplayTitle id="learn-title" lines={[t.play.learnTitle]} className="mt-3 text-6xl sm:text-7xl" />
            </div>
            <p className="text-lg text-mist">{t.play.learnBody}</p>
          </Reveal>
          <h3 className="mt-16 text-2xl font-bold">{t.play.rulesTitle}</h3>
          <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {t.play.rules.map((r, i) => (
              <Reveal
                as="li"
                key={r.title}
                delay={i * 80}
                className="relative overflow-hidden rounded-3xl border border-line/60 bg-court p-6"
              >
                <span className="display-xl text-stroke absolute -right-1 -top-3 text-8xl opacity-60" aria-hidden>
                  {i + 1}
                </span>
                <p className="relative text-xl font-bold">{r.title}</p>
                <p className="relative mt-2 text-mist">{r.body}</p>
              </Reveal>
            ))}
          </ol>
        </Container>
      </section>

      <section className="border-t border-line/50 bg-court py-20 text-center">
        <Container>
          <DisplayTitle lines={[t.play.ctaTitle]} className="text-6xl sm:text-8xl" />
          <Link to="/book" className={`${ctaPrimary} mt-8`}>
            {t.common.bookSession} <ArrowRight className="size-5" aria-hidden />
          </Link>
        </Container>
      </section>
    </>
  );
}

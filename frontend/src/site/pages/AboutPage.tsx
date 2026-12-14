import { ArrowRight, Quote } from "lucide-react";
import { Link } from "react-router";
import { formatPaise } from "../../lib/format";
import { SITE } from "../content";
import { useFacts } from "../facts";
import { useCopy } from "../i18n";
import { usePageMeta } from "../seo";
import { Container, DisplayTitle, Kicker, PageHero, Reveal, Stat } from "../ui/bits";
import { ctaPrimary } from "../ui/cta";
import { LoopVideo, Picture } from "../ui/media";

export function AboutPage() {
  const { t, lang } = useCopy();
  const f = useFacts();
  usePageMeta(t.about.metaTitle, t.about.metaDescription);

  return (
    <>
      <PageHero
        kicker={t.about.kicker}
        title={t.about.title}
        body={t.about.body(f)}
        media={<Picture id="court-wide" priority className="absolute inset-0" imgClassName="size-full object-cover opacity-50" />}
      />

      <section className="bg-night py-20 sm:py-28">
        <Container className="grid gap-14 lg:grid-cols-2 lg:items-center">
          <Reveal>
            <figure className="relative rounded-[2rem] border border-lime/30 bg-court p-8 sm:p-10">
              <Quote className="size-8 text-lime" aria-hidden />
              <blockquote className="display-xl mt-4 text-4xl sm:text-5xl">{t.about.claim}</blockquote>
              <figcaption className="mt-4 text-sm text-fog">{t.about.claimSource}</figcaption>
            </figure>
          </Reveal>
          <div className="grid grid-cols-2 gap-x-6 gap-y-10">
            <Stat value={f.courts} label={t.about.stats.courts} />
            <Stat value={f.openHours} label={t.about.stats.hours} />
            <Stat value={f.hourPaise != null ? formatPaise(f.hourPaise) : "—"} label={t.about.stats.price} />
            <Stat value={f.maxAdvanceDays} label={t.about.stats.ahead} />
          </div>
        </Container>
      </section>

      {SITE.aboutStory ? (
        <section className="bg-night pb-20">
          <Container>
            <p className="max-w-3xl text-xl leading-relaxed text-chalk/90">{SITE.aboutStory[lang]}</p>
          </Container>
        </section>
      ) : null}

      <section className="border-y border-line/50 bg-court py-20 sm:py-28">
        <Container className="grid items-center gap-12 lg:grid-cols-2">
          <Reveal variant="mask" className="relative overflow-hidden rounded-[2rem] border border-line/60">
            <div className="relative aspect-[4/3]">
              <LoopVideo id="gear" className="absolute inset-0 size-full" />
            </div>
          </Reveal>
          <Reveal delay={100}>
            <Kicker>01</Kicker>
            <DisplayTitle lines={[t.about.whyTitle]} className="mt-3 text-6xl sm:text-7xl" />
            <p className="mt-6 text-lg text-mist">{t.about.whyBody}</p>
            <Link to="/play#learn" className={`${ctaPrimary} mt-8`}>
              {t.play.learnTitle} <ArrowRight className="size-5" aria-hidden />
            </Link>
          </Reveal>
        </Container>
      </section>

      <section className="bg-night py-20 sm:py-28">
        <Container className="flex flex-col items-start gap-8 sm:flex-row sm:items-center">
          <img
            src="/brand/kvs-ventures-logo-240.webp"
            alt="KVS Ventures"
            loading="lazy"
            decoding="async"
            width={120}
            height={120}
            className="rounded-2xl bg-chalk p-3"
          />
          <div>
            <h2 className="display text-4xl uppercase">{t.about.kvsTitle}</h2>
            <p className="mt-3 max-w-2xl text-lg text-mist">{t.about.kvsBody}</p>
          </div>
        </Container>
      </section>
    </>
  );
}

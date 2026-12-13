import { ArrowRight, Banknote, CalendarX } from "lucide-react";
import { Link } from "react-router";
import { formatPaise } from "../../lib/format";
import { useFacts } from "../facts";
import { useCopy } from "../i18n";
import { usePageMeta } from "../seo";
import { Container, Kicker, PageHero, Reveal } from "../ui/bits";
import { ctaPrimary, textLink } from "../ui/cta";
import { Picture } from "../ui/media";

export function PricingPage() {
  const { t } = useCopy();
  const f = useFacts();
  usePageMeta(t.pricing.metaTitle, t.pricing.metaDescription);

  return (
    <>
      <PageHero
        kicker={t.pricing.kicker}
        title={t.pricing.title}
        body={t.pricing.body}
        media={
          <Picture id="court-chase" priority imgClassName="size-full object-cover opacity-60" className="absolute inset-0" />
        }
      />

      <section className="bg-night py-20 sm:py-28" aria-labelledby="court-prices">
        <Container>
          <Reveal className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <Kicker>01</Kicker>
              <h2 id="court-prices" className="display-xl mt-3 text-6xl sm:text-7xl">
                {t.pricing.courtTitle}
              </h2>
            </div>
            <p className="text-mist">{t.pricing.perCourt}</p>
          </Reveal>
          <div className="mt-10 grid gap-4 sm:grid-cols-3">
            {f.durationPrices.map((d, i) => (
              <Reveal
                key={d.minutes}
                delay={i * 90}
                className="group relative overflow-hidden rounded-3xl border border-line/60 bg-court p-7 transition hover:border-lime/60"
              >
                <p className="text-sm font-semibold uppercase tracking-[0.16em] text-fog">{t.pricing.durationLabel(d.minutes)}</p>
                <p className="scoreboard mt-3 text-6xl text-chalk transition group-hover:text-lime">
                  {d.paise != null ? formatPaise(d.paise) : "—"}
                </p>
                <p className="mt-2 text-sm text-mist">{t.pricing.perCourt}</p>
              </Reveal>
            ))}
          </div>
          {f.hourPaise == null ? <p className="mt-4 text-warn">{t.common.askDesk}</p> : null}
          <Link to="/book" className={`${ctaPrimary} mt-10`}>
            {t.common.bookCourt} <ArrowRight className="size-5" aria-hidden />
          </Link>
        </Container>
      </section>

      <section className="border-y border-line/50 bg-court py-20 sm:py-28" aria-labelledby="rental-prices">
        <Container className="grid gap-10 lg:grid-cols-3">
          <Reveal className="lg:col-span-1">
            <Kicker>02</Kicker>
            <h2 id="rental-prices" className="display-xl mt-3 text-5xl sm:text-6xl">
              {t.pricing.rentalTitle}
            </h2>
          </Reveal>
          <Reveal delay={100} className="rounded-3xl border border-line/60 bg-night p-7 lg:col-span-2">
            <div className="flex flex-wrap items-baseline justify-between gap-4">
              <p className="text-xl font-bold">{t.pricing.rentalItem}</p>
              <p className="scoreboard text-5xl text-lime">{f.rentalText}</p>
            </div>
            <p className="mt-3 text-sm text-fog">{t.common.indicative}</p>
          </Reveal>
        </Container>
      </section>

      <section className="bg-night py-20 sm:py-28">
        <Container className="grid gap-6 md:grid-cols-2">
          <Reveal className="rounded-3xl border border-line/60 bg-court p-7">
            <Banknote className="size-7 text-lime" aria-hidden />
            <h2 className="mt-4 text-2xl font-bold">{t.pricing.payTitle}</h2>
            <p className="mt-3 text-lg text-mist">{f.online ? t.pricing.payOnline : t.pricing.payRequest}</p>
          </Reveal>
          <Reveal delay={100} className="rounded-3xl border border-line/60 bg-court p-7">
            <CalendarX className="size-7 text-lime" aria-hidden />
            <h2 className="mt-4 text-2xl font-bold">{t.pricing.cancelTitle}</h2>
            <p className="mt-3 text-lg text-mist">{t.pricing.cancelBody(f)}</p>
            <Link to="/cancellation-policy" className={`${textLink} mt-5`}>
              {t.pricing.cancelLink} <ArrowRight className="size-4" aria-hidden />
            </Link>
          </Reveal>
        </Container>
      </section>
    </>
  );
}

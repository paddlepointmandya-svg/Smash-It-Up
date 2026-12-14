import { Clock, Landmark, ListChecks, MapPinned } from "lucide-react";
import { useRef } from "react";
import { track } from "../analytics";
import { SITE, mapEmbedUrl } from "../content";
import { useFacts } from "../facts";
import { useCopy } from "../i18n";
import { usePageMeta } from "../seo";
import { AddressBlock, ContactActions, Container, PageHero, Reveal } from "../ui/bits";
import { useInView } from "../ui/hooks";
import { Picture } from "../ui/media";

function MapCard() {
  const { t } = useCopy();
  const ref = useRef<HTMLDivElement>(null);
  // Load the map only once it is near the screen: it is the heaviest thing on this page.
  const near = useInView(ref, "300px", true);
  return (
    <div ref={ref} className="overflow-hidden rounded-[2rem] border border-line/60 bg-court">
      <div className="flex items-center gap-2 px-5 py-4 text-sm font-semibold">
        <MapPinned className="size-4 text-lime" aria-hidden /> {t.visit.mapTitle}
      </div>
      <div className="relative aspect-[4/3] bg-raised">
        {near ? (
          <iframe
            title={`${t.visit.mapTitle}: Smash It Up, Mandya`}
            src={mapEmbedUrl(SITE.geo.lat, SITE.geo.lng)}
            className="absolute inset-0 size-full border-0"
            loading="lazy"
            referrerPolicy="no-referrer"
            onLoad={() => track("map_load")}
          />
        ) : null}
      </div>
      <p className="px-5 py-3 text-xs text-fog">{t.visit.mapCredit}</p>
    </div>
  );
}

export function VisitPage() {
  const { t } = useCopy();
  const f = useFacts();
  usePageMeta(t.visit.metaTitle, t.visit.metaDescription);

  return (
    <>
      <PageHero
        kicker={t.visit.kicker}
        title={t.visit.title}
        body={t.visit.landmarkBody}
        media={<Picture id="exterior" priority className="absolute inset-0" imgClassName="size-full object-cover opacity-45" />}
      >
        <ContactActions phone={f.phone} address={f.address} className="mt-8" />
      </PageHero>

      <section className="bg-night py-16 sm:py-24">
        <Container className="grid gap-10 lg:grid-cols-[1fr_1.15fr]">
          <div className="flex flex-col gap-6">
            <Reveal className="rounded-[2rem] border border-line/60 bg-court p-6 sm:p-8">
              <p className="kicker">{t.visit.addressLabel}</p>
              <AddressBlock lines={f.address} className="mt-4 text-lg" />
              <p className="mt-5 flex items-start gap-3 text-mist">
                <Landmark className="mt-0.5 size-5 shrink-0 text-lime" aria-hidden /> {t.visit.landmarkBody}
              </p>
            </Reveal>
            <Reveal delay={80} className="rounded-[2rem] border border-line/60 bg-court p-6 sm:p-8">
              <p className="kicker">{t.visit.hoursLabel}</p>
              <p className="scoreboard mt-3 flex items-center gap-3 text-3xl">
                <Clock className="size-6 text-lime" aria-hidden /> {f.hoursText}
              </p>
            </Reveal>
            <Reveal delay={160} className="rounded-[2rem] border border-line/60 bg-court p-6 sm:p-8">
              <p className="kicker flex items-center gap-2">
                <ListChecks className="size-4" aria-hidden /> {t.visit.rulesTitle}
              </p>
              <ul className="mt-4 grid gap-2 text-mist">
                {t.visit.rules(f).map((r) => (
                  <li key={r} className="flex gap-3">
                    <span className="mt-2.5 size-1.5 shrink-0 rounded-full bg-lime" aria-hidden />
                    {r}
                  </li>
                ))}
              </ul>
            </Reveal>
          </div>
          <div className="flex flex-col gap-6">
            <Reveal>
              <MapCard />
            </Reveal>
            <Reveal delay={100} variant="mask" className="overflow-hidden rounded-[2rem] border border-line/60">
              <p className="bg-court px-5 py-4 text-sm font-semibold">{t.visit.lookTitle}</p>
              <Picture id="exterior" sizes="(min-width: 1024px) 50vw, 100vw" imgClassName="aspect-[4/3] w-full object-cover" />
            </Reveal>
          </div>
        </Container>
      </section>
    </>
  );
}

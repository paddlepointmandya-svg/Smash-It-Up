import { Plus } from "lucide-react";
import { useFacts } from "../facts";
import { useCopy } from "../i18n";
import { useJsonLd, usePageMeta } from "../seo";
import { ContactActions, Container, PageHero, Reveal } from "../ui/bits";

export function FaqPage() {
  const { t, lang } = useCopy();
  const f = useFacts();
  usePageMeta(t.faq.metaTitle, t.faq.metaDescription);
  const items = t.faq.items(f);
  useJsonLd(
    "faq",
    f.ready
      ? {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          inLanguage: lang === "kn" ? "kn-IN" : "en-IN",
          mainEntity: items.map((i) => ({ "@type": "Question", name: i.q, acceptedAnswer: { "@type": "Answer", text: i.a } })),
        }
      : null,
  );

  return (
    <>
      <PageHero kicker={t.faq.kicker} title={[t.faq.title]} body={t.faq.body}>
        <ContactActions phone={f.phone} address={f.address} className="mt-8" />
      </PageHero>
      <section className="bg-night py-14 sm:py-20">
        <Container className="max-w-4xl">
          <div className="divide-y divide-line/60 border-y border-line/60">
            {items.map((item, i) => (
              <Reveal key={item.q} delay={Math.min(i, 6) * 40}>
                <details className="group py-2" open={i === 0}>
                  <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 text-lg font-bold sm:text-xl [&::-webkit-details-marker]:hidden">
                    {item.q}
                    <Plus
                      className="size-5 shrink-0 text-lime transition-transform duration-300 group-open:rotate-45"
                      aria-hidden
                    />
                  </summary>
                  <p className="pb-5 pr-10 text-lg text-mist">{item.a}</p>
                </details>
              </Reveal>
            ))}
          </div>
        </Container>
      </section>
    </>
  );
}

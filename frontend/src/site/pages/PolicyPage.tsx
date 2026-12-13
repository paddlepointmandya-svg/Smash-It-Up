import { FileWarning } from "lucide-react";
import { SITE } from "../content";
import { type Facts, useFacts } from "../facts";
import { useCopy } from "../i18n";
import { type Policy, cancellationPolicy, privacyPolicy, termsPolicy } from "../policies";
import { usePageMeta } from "../seo";
import { Container } from "../ui/bits";

function PolicyView({ build }: { build: (f: Facts) => Policy }) {
  const { t } = useCopy();
  const f = useFacts();
  const policy = build(f);
  usePageMeta(policy.title, policy.intro.slice(0, 155));
  return (
    <article className="bg-night pb-24 pt-28 sm:pt-36">
      <Container className="max-w-3xl">
        <p className="kicker">{t.footer.legal}</p>
        <h1 className="display-xl mt-4 text-6xl sm:text-7xl">{policy.title}</h1>
        <p className="mt-4 text-sm text-fog">{t.policy.updated(SITE.policiesUpdated)}</p>
        {!SITE.policiesApproved ? (
          <p className="mt-4 inline-flex items-center gap-2 rounded-full border border-warn/40 bg-warn/10 px-3 py-1.5 text-sm font-semibold text-warn">
            <FileWarning className="size-4" aria-hidden /> {t.policy.draft}
          </p>
        ) : null}
        {t.policy.englishOnly ? <p className="mt-4 text-mist">{t.policy.englishOnly}</p> : null}
        <div lang="en" className="mt-10 flex flex-col gap-10 text-lg leading-relaxed text-chalk/90">
          <p>{policy.intro}</p>
          {policy.sections.map((s) => (
            <section key={s.heading}>
              <h2 className="text-2xl font-bold text-chalk">{s.heading}</h2>
              {s.paragraphs?.map((p) => (
                <p key={p} className="mt-3 text-mist">
                  {p}
                </p>
              ))}
              {s.list ? (
                <ul className="mt-3 grid gap-2 text-mist">
                  {s.list.map((li) => (
                    <li key={li} className="flex gap-3">
                      <span className="mt-3 size-1.5 shrink-0 rounded-full bg-lime" aria-hidden />
                      {li}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ))}
        </div>
      </Container>
    </article>
  );
}

export const PrivacyPage = () => <PolicyView build={privacyPolicy} />;
export const TermsPage = () => <PolicyView build={termsPolicy} />;
export const CancellationPage = () => <PolicyView build={cancellationPolicy} />;

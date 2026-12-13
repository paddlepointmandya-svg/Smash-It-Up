import { Link } from "react-router";
import { KvsCredit, Logo } from "../../design-system";
import { useFacts } from "../facts";
import { useCopy } from "../i18n";
import { AddressBlock, ContactActions } from "../ui/bits";
import { LangToggle, useNavItems } from "./SiteHeader";

export function SiteFooter() {
  const { t } = useCopy();
  const facts = useFacts();
  const items = useNavItems();
  const link = "text-mist transition hover:text-lime";
  return (
    <footer className="relative overflow-hidden border-t border-line/60 bg-night no-print">
      <div className="mx-auto max-w-7xl px-4 pt-16 pb-10 sm:px-6">
        <p className="display-xl text-[17vw] leading-[0.8] text-chalk/95 sm:text-[12vw] lg:text-[10.5rem]" aria-hidden>
          Smash <span className="text-lime">It Up</span>
        </p>
        <p className="mt-4 text-lg font-semibold uppercase tracking-[0.2em] text-fog">{t.footer.tagline}</p>
        <div className="mt-14 grid gap-10 md:grid-cols-[1.4fr_1fr_1fr]">
          <div className="flex flex-col gap-5">
            <div className="flex items-center gap-3">
              <Logo size={56} />
              <div>
                <p className="display text-2xl uppercase">Smash It Up</p>
                <p className="text-sm text-fog">{t.common.open(facts.hoursText)}</p>
              </div>
            </div>
            <AddressBlock lines={facts.address} />
            <ContactActions phone={facts.phone} address={facts.address} />
          </div>
          <nav aria-label={t.footer.explore} className="flex flex-col gap-2.5">
            <p className="kicker mb-1">{t.footer.explore}</p>
            {items.map((i) => (
              <Link key={i.to} to={i.to} className={link}>
                {i.label}
              </Link>
            ))}
            <Link to="/about" className={link}>
              {t.nav.about}
            </Link>
            <Link to="/my-bookings" className={link}>
              {t.nav.myBookings}
            </Link>
          </nav>
          <nav aria-label={t.footer.legal} className="flex flex-col gap-2.5">
            <p className="kicker mb-1">{t.footer.legal}</p>
            <Link to="/privacy" className={link}>
              {t.footer.privacy}
            </Link>
            <Link to="/terms" className={link}>
              {t.footer.terms}
            </Link>
            <Link to="/cancellation-policy" className={link}>
              {t.footer.cancellation}
            </Link>
            <LangToggle className="mt-4 self-start" />
          </nav>
        </div>
        <div className="mt-14 flex flex-col gap-4 border-t border-line/60 pt-6 text-sm text-fog sm:flex-row sm:items-center sm:justify-between">
          <KvsCredit />
          <p>
            {t.footer.rights(new Date().getFullYear())} · {t.footer.media}
          </p>
        </div>
      </div>
    </footer>
  );
}

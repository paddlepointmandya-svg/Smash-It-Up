import { Outlet, ScrollRestoration, useLocation } from "react-router";
import { useEnsureSession } from "../lib/session";
import { LangProvider, useCopy } from "../site/i18n";
import { SiteFooter } from "../site/layout/SiteFooter";
import { SiteHeader } from "../site/layout/SiteHeader";
import { Cursor, ScrollProgress, useSmoothScroll } from "../site/ui/motion";

/** Public pages that open with a full-bleed hero (the header floats over it until you scroll). */
const SHOWCASE = new Set(["/", "/play", "/pricing", "/tour", "/gallery", "/about", "/contact", "/faq"]);

function Shell() {
  const { t } = useCopy();
  const { pathname } = useLocation();
  const showcase = SHOWCASE.has(pathname);
  // Smooth scroll, custom cursor and the progress line belong to the showcase pages, never to booking forms.
  useSmoothScroll(showcase, pathname);
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-lime focus:px-3 focus:py-2 focus:text-night"
      >
        {t.nav.skip}
      </a>
      {showcase ? <ScrollProgress /> : null}
      {showcase ? <Cursor /> : null}
      <SiteHeader overlay={showcase} />
      <main id="main" className="flex-1">
        <Outlet />
      </main>
      <SiteFooter />
      <ScrollRestoration />
    </div>
  );
}

export function CustomerLayout() {
  useEnsureSession("customer");
  return (
    <LangProvider>
      <Shell />
    </LangProvider>
  );
}

/** Booking, payment and account pages: a narrow column below the fixed header. At least a screen tall, so the
 * footer never sits in view while the booking form loads (no layout shift). */
export function AppColumn() {
  return (
    <div className="mx-auto min-h-[100svh] w-full max-w-5xl px-4 pb-32 pt-24 lg:pt-28">
      <Outlet />
    </div>
  );
}

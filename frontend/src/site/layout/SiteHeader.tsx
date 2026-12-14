import clsx from "clsx";
import { Menu, Ticket, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { Logo } from "../../design-system";
import { track } from "../analytics";
import { useCopy } from "../i18n";

export function useNavItems() {
  const { t } = useCopy();
  return [
    { to: "/play", label: t.nav.play },
    { to: "/pricing", label: t.nav.pricing },
    { to: "/tour", label: t.nav.tour },
    { to: "/gallery", label: t.nav.gallery },
    { to: "/contact", label: t.nav.visit },
    { to: "/faq", label: t.nav.faq },
  ];
}

export function LangToggle({ className }: { className?: string }) {
  const { t, lang, setLang } = useCopy();
  return (
    <button
      type="button"
      onClick={() => setLang(lang === "en" ? "kn" : "en")}
      className={clsx(
        "inline-flex min-h-9 items-center rounded-full border border-line px-3 text-sm font-semibold text-mist transition hover:border-lime hover:text-lime",
        className,
      )}
      aria-label={t.switchLabel}
      lang={lang === "en" ? "kn" : "en"}
    >
      {t.switchTo}
    </button>
  );
}

export function SiteHeader({ overlay }: { overlay: boolean }) {
  const { t } = useCopy();
  const items = useNavItems();
  const { pathname } = useLocation();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    // Over the pinned 3D hero the header stays see-through until the story has played out.
    const on = () => {
      const hero = document.querySelector<HTMLElement>("[data-pinned-hero]");
      const limit = hero ? hero.offsetTop + hero.offsetHeight - window.innerHeight : 24;
      setScrolled(window.scrollY > limit);
    };
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        menuButton.current?.focus();
      }
    };
    document.documentElement.classList.add("overflow-hidden");
    window.dispatchEvent(new Event("siu:scroll-lock"));
    window.addEventListener("keydown", onKey);
    return () => {
      document.documentElement.classList.remove("overflow-hidden");
      window.dispatchEvent(new Event("siu:scroll-unlock"));
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const solid = !overlay || scrolled || open;
  return (
    <>
      <header
        className={clsx(
          "fixed inset-x-0 top-0 z-50 transition-[background-color,border-color,backdrop-filter] duration-300 no-print",
          solid ? "border-b border-line/50 bg-night/85 backdrop-blur-md" : "border-b border-transparent bg-transparent",
        )}
      >
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:px-6 lg:h-20">
          <Link to="/" className="flex items-center gap-2.5" aria-label="Smash It Up home">
            <Logo size={44} className="lg:size-[52px]" />
            <span className="display hidden text-2xl uppercase tracking-tight sm:inline">Smash It Up</span>
          </Link>
          <nav aria-label={t.nav.main} className="ml-6 hidden items-center gap-1 lg:flex">
            {items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  clsx(
                    "nav-link rounded-full px-3 py-2 text-[0.95rem] font-semibold transition-colors",
                    isActive ? "text-lime" : "text-mist hover:text-chalk",
                  )
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <LangToggle className="hidden sm:inline-flex" />
            <NavLink
              to="/my-bookings"
              className={({ isActive }) =>
                clsx(
                  "hidden min-h-9 items-center gap-1.5 rounded-full px-3 text-sm font-semibold md:inline-flex",
                  isActive ? "text-lime" : "text-mist hover:text-chalk",
                )
              }
            >
              <Ticket className="size-4" aria-hidden /> {t.nav.myBookings}
            </NavLink>
            <Link
              to="/book"
              onClick={() => track("book_click", { from: "header" })}
            data-magnetic
              className="btn-shine inline-flex min-h-10 items-center rounded-full bg-lime px-4 text-sm font-bold uppercase tracking-wide text-night transition hover:bg-lime-dim lg:min-h-11 lg:px-5"
            >
              {t.nav.book}
            </Link>
            <button
              ref={menuButton}
              type="button"
              onClick={() => setOpen((o) => !o)}
              className="grid size-10 place-items-center rounded-full border border-line text-chalk lg:hidden"
              aria-expanded={open}
              aria-controls="site-menu"
              aria-label={open ? t.nav.close : t.nav.menu}
            >
              {open ? <X className="size-5" aria-hidden /> : <Menu className="size-5" aria-hidden />}
            </button>
          </div>
        </div>
      </header>
      <div
        id="site-menu"
        hidden={!open}
        data-lenis-prevent
        className="fixed inset-x-0 bottom-0 top-16 z-40 overflow-y-auto bg-night/97 px-6 pb-10 pt-6 backdrop-blur-xl lg:hidden"
      >
        <nav aria-label={t.nav.main} className="flex flex-col">
          {[
            { to: "/", label: t.nav.home },
            ...items,
            { to: "/about", label: t.nav.about },
            { to: "/my-bookings", label: t.nav.myBookings },
          ].map((item, i) => (
            <NavLink
              key={item.to}
              to={item.to}
              end
              style={{ animationDelay: `${i * 40}ms` }}
              className={({ isActive }) =>
                clsx(
                  "menu-item display-xl flex items-baseline gap-4 border-b border-line/50 py-3 text-4xl",
                  isActive ? "text-lime" : "text-chalk",
                )
              }
            >
              <span className="font-sans text-xs font-semibold not-italic tracking-widest text-fog">
                {String(i + 1).padStart(2, "0")}
              </span>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-8 flex flex-wrap items-center gap-3">
          <LangToggle />
        </div>
      </div>
    </>
  );
}

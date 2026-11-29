import { clsx } from "clsx";
import { Link, NavLink, Outlet, ScrollRestoration } from "react-router";
import { KvsCredit, Logo } from "../design-system";
import { useEnsureSession } from "../lib/session";

const navClass = ({ isActive }: { isActive: boolean }) =>
  clsx("rounded-lg px-3 py-2 text-sm font-semibold transition-colors", isActive ? "text-lime" : "text-mist hover:text-chalk");

export function CustomerLayout() {
  useEnsureSession("customer");
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-lime focus:px-3 focus:py-2 focus:text-night">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-line/60 bg-night/90 backdrop-blur no-print">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-4 py-2">
          <Link to="/" className="flex items-center gap-2" aria-label="Smash It Up home">
            <Logo size={44} />
            <span className="display hidden text-2xl sm:inline">Smash It Up</span>
          </Link>
          <nav aria-label="Main" className="flex items-center gap-1">
            <NavLink to="/book" className={navClass}>
              Book
            </NavLink>
            <NavLink to="/my-bookings" className={navClass}>
              My bookings
            </NavLink>
            <NavLink to="/contact" className={navClass}>
              Visit
            </NavLink>
          </nav>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 pb-32 pt-5">
        <Outlet />
      </main>
      <footer className="border-t border-line/60 no-print">
        <div className="mx-auto flex max-w-5xl flex-col gap-3 px-4 py-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="display text-xl text-mist">Play hard. Stay active.</p>
          <KvsCredit />
        </div>
      </footer>
      <ScrollRestoration />
    </div>
  );
}

import { isRouteErrorResponse, useRouteError } from "react-router";
import { ButtonLink, CourtGlyph, Logo, Spinner } from "./design-system";

/** Shown while the first lazily loaded route (the desk) downloads. */
export function BootFallback() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4">
      <Logo size={96} />
      <Spinner label="Loading" />
    </div>
  );
}

export function NotFoundPage({ home = "/" }: { home?: string }) {
  return (
    <div className="flex flex-col items-center gap-5 py-14 text-center">
      <CourtGlyph state="closed" className="h-36" label="Empty court" />
      <h1 className="display text-5xl">Out of bounds</h1>
      <p className="max-w-sm text-mist">This page doesn't exist. Check the link, or head back and pick a court.</p>
      <ButtonLink to={home}>{home === "/" ? "Back to Smash It Up" : "Back to live courts"}</ButtonLink>
    </div>
  );
}

export function AdminNotFound() {
  return <NotFoundPage home="/admin" />;
}

function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(message);
}

/** Route error boundary: 404s from the router, failed lazy chunks after a deploy, and render crashes. */
export function RouteError() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFoundPage />;
  const stale = isChunkLoadError(error);
  if (import.meta.env.DEV && !stale) console.error(error);
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-5 px-4 py-14 text-center">
      <CourtGlyph state="maintenance" className="h-36" label="Court under maintenance" />
      <h1 className="display text-5xl">{stale ? "New version ready" : "Something broke"}</h1>
      <p className="text-mist">
        {stale
          ? "Smash It Up was updated while this page was open. Reload to get the latest version."
          : "This screen hit an unexpected error. Reload the page; if it keeps happening, ask the front desk for help."}
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="inline-flex min-h-11 items-center rounded-xl bg-lime px-5 font-bold text-night"
      >
        Reload page
      </button>
    </div>
  );
}

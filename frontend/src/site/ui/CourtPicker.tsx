import clsx from "clsx";
import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router";
import { Skeleton } from "../../design-system";
import { formatTime } from "../../lib/format";
import { useCourtStatus } from "../../lib/queries";
import type { CourtStatus } from "../../lib/types";
import { track } from "../analytics";
import { useCopy } from "../i18n";

/**
 * A pickleball court seen from above, in the venue's real colours (blue court, lighter kitchen, green surround).
 * Units are feet: 20 × 44 court, 7-foot kitchen each side of the net, 5-foot surround.
 */
function TopDownCourt({ state, id }: { state: CourtStatus["state"]; id: string }) {
  const free = state === "available";
  return (
    <svg viewBox="0 0 30 54" className="h-auto w-full" role="presentation">
      <defs>
        <pattern id={`hatch-${id}`} width="2" height="2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="2" stroke="#ffb547" strokeWidth="0.5" opacity="0.6" />
        </pattern>
      </defs>
      <rect x="0" y="0" width="30" height="54" rx="1.6" fill="#1d6a37" />
      <rect x="5" y="5" width="20" height="44" fill="#1a4fa8" />
      <rect x="5" y="20" width="20" height="14" fill="#2f86d4" />
      <g stroke="#f6f7f9" strokeWidth="0.32" fill="none">
        <rect x="5" y="5" width="20" height="44" />
        <line x1="5" y1="20" x2="25" y2="20" />
        <line x1="5" y1="34" x2="25" y2="34" />
        <line x1="15" y1="5" x2="15" y2="20" />
        <line x1="15" y1="34" x2="15" y2="49" />
      </g>
      <line x1="3.6" y1="27" x2="26.4" y2="27" stroke="#04294a" strokeWidth="0.7" />
      <circle cx="3.6" cy="27" r="0.7" fill="#c7f317" />
      <circle cx="26.4" cy="27" r="0.7" fill="#c7f317" />
      {state === "in_use" ? <rect x="0" y="0" width="30" height="54" rx="1.6" fill="#050b14" opacity="0.5" /> : null}
      {state === "closed" ? <rect x="0" y="0" width="30" height="54" rx="1.6" fill="#050b14" opacity="0.72" /> : null}
      {state === "maintenance" ? <rect x="0" y="0" width="30" height="54" rx="1.6" fill={`url(#hatch-${id})`} /> : null}
      {free ? <rect x="0.4" y="0.4" width="29.2" height="53.2" rx="1.4" fill="none" stroke="#c7f317" strokeWidth="0.8" /> : null}
    </svg>
  );
}

export function CourtPicker({ className }: { className?: string }) {
  const { t } = useCopy();
  const status = useCourtStatus();

  const line = (s: CourtStatus) => {
    switch (s.state) {
      case "available":
        return t.status.available;
      case "in_use":
        return t.status.inUse(s.next_free_at ? formatTime(s.next_free_at) : undefined);
      case "maintenance":
        return t.status.maintenance(s.until ? formatTime(s.until) : undefined);
      default:
        return t.status.closed;
    }
  };

  return (
    <div className={className}>
      <div className="grid grid-cols-2 gap-4 sm:gap-6">
        {status.isPending
          ? [0, 1].map((i) => <Skeleton key={i} className="aspect-[30/54] w-full rounded-2xl" />)
          : (status.data ?? []).map((s) => {
              const free = s.state === "available";
              return (
                <Link
                  key={s.court.id}
                  to={`/book/${s.court.slug}`}
                  onClick={() => track("court_tap", { state: s.state })}
                  data-cursor={t.cursor.play}
                  className="group flex flex-col gap-3 rounded-2xl p-2 outline-offset-4 transition-transform duration-300 hover:-translate-y-1"
                  aria-label={`${s.court.name}: ${line(s)}. ${t.status.tap}`}
                >
                  <div
                    className={clsx(
                      "relative rounded-xl transition duration-300",
                      free && "court-glow group-hover:drop-shadow-[0_0_22px_rgb(199_243_23/0.55)]",
                    )}
                  >
                    <TopDownCourt state={s.state} id={s.court.id} />
                    {free ? (
                      <span className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-full bg-night/85 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-lime opacity-0 backdrop-blur transition group-hover:opacity-100 group-focus-visible:opacity-100">
                        {t.status.tap} <ArrowUpRight className="size-3.5" aria-hidden />
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-start justify-between gap-2 px-1">
                    <div>
                      <p className="scoreboard text-2xl leading-none sm:text-3xl">{s.court.name}</p>
                      <p className={clsx("mt-1 text-sm", free ? "font-semibold text-lime" : "text-mist")}>
                        {free ? (
                          <span className="pulse-available mr-1.5 inline-block size-2 rounded-full bg-lime align-middle" />
                        ) : null}
                        {line(s)}
                      </p>
                    </div>
                    <ArrowUpRight className="size-5 shrink-0 text-fog transition group-hover:text-lime" aria-hidden />
                  </div>
                </Link>
              );
            })}
      </div>
      {status.isError ? <p className="mt-3 text-sm text-warn">{t.status.unavailable}</p> : null}
    </div>
  );
}

import { CalendarDays, MapPin, Smartphone, Ticket } from "lucide-react";
import { Link } from "react-router";
import { ButtonLink, CourtGlyph, Logo, Skeleton } from "../design-system";
import { courtLabel, courtsLine, formatTime } from "../lib/format";
import { useCourtStatus, useFacility } from "../lib/queries";
import type { CourtStatus } from "../lib/types";

function statusLine(s: CourtStatus): string {
  switch (s.state) {
    case "available":
      return "Available now";
    case "in_use":
      return s.next_free_at ? `In use · free at ${formatTime(s.next_free_at)}` : "In use";
    case "maintenance":
      return s.until ? `Maintenance until ${formatTime(s.until)}` : "Under maintenance";
    default:
      return "Closed now";
  }
}

export function HomePage() {
  const status = useCourtStatus();
  const facility = useFacility();
  const courts = facility.data?.courts ?? [];

  return (
    <div className="flex flex-col gap-12">
      <section className="grid items-center gap-8 pt-2 md:grid-cols-[1.1fr_1fr]">
        <div className="rise-in flex flex-col items-center gap-5 text-center md:items-start md:text-left">
          <Logo size={176} className="md:-ml-3" />
          <h1 className="display text-5xl sm:text-6xl">
            Play hard.
            <br />
            Stay active.
          </h1>
          <p className="max-w-md text-lg text-mist">
            {courts.length ? courtsLine(courts) : "Courts"}, bookable in under a minute. Pick a time, confirm your
            number, pay, and walk on.
          </p>
          <ButtonLink to="/book" size="lg" className="w-full max-w-xs" icon={<CalendarDays className="size-5" aria-hidden />}>
            Book a court
          </ButtonLink>
        </div>

        <div aria-labelledby="courts-now" className="rounded-[var(--radius-court)] border border-line/70 bg-court p-5">
          <div className="mb-4 flex items-baseline justify-between">
            <h2 id="courts-now" className="text-lg font-bold">
              Courts right now
            </h2>
            <span className="text-sm text-fog">Updates every 30 s</span>
          </div>
          <div className="grid grid-cols-2 gap-4">
            {status.isPending
              ? [0, 1].map((i) => <Skeleton key={i} className="aspect-[61/134] w-full" />)
              : (status.data ?? []).map((s) => (
                  <Link
                    key={s.court.id}
                    to={`/book/${s.court.slug}`}
                    className="group flex flex-col items-center gap-3 rounded-2xl p-2 transition-colors hover:bg-raised"
                  >
                    <CourtGlyph
                      state={s.state}
                      sport={s.court.sport}
                      className="w-full max-w-[150px]"
                      label={`${s.court.name}: ${statusLine(s)}`}
                    />
                    <div className="text-center">
                      <p className="scoreboard text-2xl">{courtLabel(s.court.name)}</p>
                      <p className={s.state === "available" ? "font-semibold text-lime" : "text-mist"}>{statusLine(s)}</p>
                    </div>
                  </Link>
                ))}
          </div>
          {status.isError ? <p className="mt-3 text-sm text-warn">Live status is unavailable right now.</p> : null}
        </div>
      </section>

      <section aria-labelledby="how" className="flex flex-col gap-5">
        <h2 id="how" className="display text-4xl">
          How booking works
        </h2>
        <ol className="grid gap-4 sm:grid-cols-3">
          {[
            { icon: CalendarDays, title: "Pick a time", body: "Choose a court, a day and how long you want to play." },
            { icon: Smartphone, title: "Confirm your number", body: "A 6-digit code keeps your booking safe. No passwords." },
            { icon: Ticket, title: "Pay and play", body: "Pay online, then show your booking QR at the front desk." },
          ].map((step, i) => (
            <li key={step.title} className="flex gap-4 rounded-2xl border border-line/70 bg-court p-5">
              <span className="scoreboard text-5xl leading-none text-lime" aria-hidden>
                {i + 1}
              </span>
              <div>
                <p className="flex items-center gap-2 text-lg font-bold">
                  <step.icon className="size-5 text-electric" aria-hidden />
                  {step.title}
                </p>
                <p className="text-mist">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-line/70 bg-court p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-lg font-bold">Scanning a QR at the venue?</p>
          <p className="text-mist">Each court has its own code. It opens that court's booking page directly.</p>
        </div>
        {facility.data?.maps_url ? (
          <a className="inline-flex items-center gap-2 font-semibold text-electric" href={facility.data.maps_url} target="_blank" rel="noreferrer">
            <MapPin className="size-5" aria-hidden /> Get directions
          </a>
        ) : (
          <Link to="/contact" className="inline-flex items-center gap-2 font-semibold text-electric">
            <MapPin className="size-5" aria-hidden /> Visit us
          </Link>
        )}
      </section>
    </div>
  );
}

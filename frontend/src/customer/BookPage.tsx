import { clsx } from "clsx";
import { QrCode } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { Button, ButtonLink, ErrorNotice, Pill, Skeleton, Tabs, buttonClass, useToast } from "../design-system";
import {
  addDays,
  dayLabel,
  dayNumber,
  durationLabel,
  formatDay,
  formatPaise,
  formatRange,
  timeParts,
  ymdIST,
} from "../lib/format";
import { useAvailability, useFacility } from "../lib/queries";
import { saveSelection } from "../lib/selection";
import { REASON_LABEL, groupByPeriod, mergeSlots, pickOption } from "../lib/slots";
import { RequestBooking } from "./RequestBooking";

/** Until online payment is live the player page is the simple request form (day, time dropdown, name + mobile). */
export function BookPage() {
  const facility = useFacility();
  return facility.data?.online_booking_enabled === false ? <RequestBooking /> : <OnlineBooking />;
}

function OnlineBooking() {
  const { courtSlug } = useParams();
  const [params] = useSearchParams();
  const qr = params.get("qr");
  const navigate = useNavigate();
  const toast = useToast();
  const facility = useFacility();
  const policy = facility.data?.policy;
  const courts = facility.data?.courts ?? [];
  const court = courts.find((c) => c.slug === courtSlug) ?? null;

  const today = ymdIST();
  const [date, setDate] = useState(today);
  const [duration, setDuration] = useState(60);
  const [selectedStart, setSelectedStart] = useState<string | null>(null);
  const [chosenCourtId, setChosenCourtId] = useState<string | null>(null);

  useEffect(() => {
    if (policy && !policy.allowed_durations.includes(duration)) setDuration(policy.allowed_durations.includes(60) ? 60 : (policy.allowed_durations[0] ?? 60));
  }, [policy, duration]);

  const availability = useAvailability(date, duration, !!policy);
  // While another day loads we keep showing the previous grid, but it must not be bookable.
  const stale = availability.isPlaceholderData;
  const merged = useMemo(() => mergeSlots(availability.data?.courts ?? [], court?.id ?? null), [availability.data, court]);
  const selected = merged.find((s) => s.start_at === selectedStart) ?? null;
  const option = selected ? pickOption(selected, chosenCourtId ?? court?.id ?? null) : null;

  // Live refresh: if our pick was taken in the meantime, say so and clear it.
  useEffect(() => {
    if (selectedStart && selected && !selected.available.length) {
      setSelectedStart(null);
      toast({ tone: "danger", title: "That slot was just taken", body: "Pick another time." });
    }
  }, [selected, selectedStart, toast]);

  const days = useMemo(
    () => Array.from({ length: (policy?.max_advance_days ?? 14) + 1 }, (_, i) => addDays(today, i)),
    [today, policy?.max_advance_days],
  );
  const groups = groupByPeriod(merged);

  function changeCourt(slug: string) {
    setSelectedStart(null);
    setChosenCourtId(null);
    const q = qr ? `?qr=${encodeURIComponent(qr)}` : "";
    navigate(slug === "any" ? `/book${q}` : `/book/${slug}${q}`, { replace: true });
  }

  function proceed() {
    if (!selected || !option || option.slot.price_paise === null) return;
    saveSelection({
      courtId: option.court.id,
      courtName: option.court.name,
      courtSlug: option.court.slug,
      startAt: option.slot.start_at,
      endAt: option.slot.end_at,
      durationMinutes: duration,
      pricePaise: option.slot.price_paise,
      labels: option.slot.labels,
      qrCode: qr,
    });
    navigate("/checkout");
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="display text-5xl">Book a court</h1>
        {qr && court ? (
          <p className="inline-flex items-center gap-2 text-mist">
            <QrCode className="size-4 text-lime" aria-hidden /> You scanned the code on {court.name}.
          </p>
        ) : null}
      </header>

      {facility.isPending ? (
        <Skeleton className="h-40" />
      ) : facility.isError ? (
        <ErrorNotice error={facility.error} />
      ) : (
        <>
          <Tabs
            label="Court"
            value={court?.slug ?? "any"}
            onChange={changeCourt}
            options={[{ value: "any", label: "Any court" }, ...courts.map((c) => ({ value: c.slug, label: c.name.replace("Badminton ", "") }))]}
          />

          <div role="group" aria-label="Day" className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1">
            {days.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={d === date}
                onClick={() => {
                  setDate(d);
                  setSelectedStart(null);
                }}
                className={clsx(
                  "flex min-w-16 snap-start flex-col items-center rounded-xl border px-3 py-2 transition-colors",
                  d === date ? "border-lime bg-lime text-night" : "border-line bg-court text-chalk hover:border-mist/50",
                )}
              >
                <span className="text-xs font-semibold">{dayLabel(d, today)}</span>
                <span className="scoreboard text-2xl leading-tight">{dayNumber(d)}</span>
              </button>
            ))}
          </div>

          <div role="group" aria-label="Duration" className="flex flex-wrap gap-2">
            {(policy?.allowed_durations ?? []).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={m === duration}
                onClick={() => {
                  setDuration(m);
                  setSelectedStart(null);
                }}
                className={clsx(
                  "min-h-11 rounded-full border px-4 font-semibold transition-colors",
                  m === duration ? "border-electric bg-electric/15 text-chalk" : "border-line text-mist hover:text-chalk",
                )}
              >
                {durationLabel(m)}
              </button>
            ))}
          </div>

          <section
            aria-label="Available times"
            className={clsx("flex flex-col gap-6 transition-opacity", stale && "opacity-50")}
            aria-busy={availability.isFetching}
          >
            {availability.isPending ? (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {Array.from({ length: 10 }, (_, i) => (
                  <Skeleton key={i} className="h-20" />
                ))}
              </div>
            ) : availability.isError ? (
              <ErrorNotice error={availability.error} />
            ) : groups.length === 0 ? (
              <p className="text-mist">No sessions on {formatDay(date)}. Try another day.</p>
            ) : (
              groups.map((g) => (
                <div key={g.period} className="flex flex-col gap-2">
                  <h2 className="text-sm font-bold text-fog">{g.period}</h2>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                    {g.slots.map((s) => {
                      const open = s.available.length > 0;
                      const isSelected = s.start_at === selectedStart;
                      const t = timeParts(s.start_at);
                      const reason = s.options[0]?.slot.reason;
                      return (
                        <button
                          key={s.start_at}
                          type="button"
                          disabled={!open || stale}
                          aria-pressed={isSelected}
                          onClick={() => {
                            setSelectedStart(s.start_at);
                            setChosenCourtId(null);
                          }}
                          aria-label={`${formatRange(s.start_at, s.end_at)}${open ? `, ${formatPaise(s.price_paise ?? 0)}` : `, ${REASON_LABEL[reason ?? ""] ?? "unavailable"}`}`}
                          className={clsx(
                            "flex min-h-20 flex-col items-start justify-between rounded-xl border p-2.5 text-left transition-colors",
                            isSelected
                              ? "border-lime bg-lime text-night"
                              : open
                                ? "border-line bg-court hover:border-lime/60"
                                : "cursor-not-allowed border-line/40 bg-night text-fog line-through decoration-fog/50",
                          )}
                        >
                          <span className="scoreboard text-2xl leading-none">
                            {t.hm}
                            <span className="ml-0.5 text-sm not-italic">{t.period}</span>
                          </span>
                          {open ? (
                            <span className={clsx("text-sm font-semibold", isSelected ? "text-night" : "text-mist")}>
                              {formatPaise(s.price_paise ?? 0)}
                              {!court && s.available.length > 1 ? <span className="font-normal"> · {s.available.length} courts</span> : null}
                            </span>
                          ) : (
                            <span className="text-xs no-underline">{REASON_LABEL[reason ?? ""] ?? "Unavailable"}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </section>
        </>
      )}

      {selected && option ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-court/95 px-4 pb-[calc(env(safe-area-inset-bottom)+12px)] pt-3 backdrop-blur no-print">
          <div className="mx-auto flex max-w-5xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col gap-1">
              <p className="font-semibold">
                {option.court.name} · {formatDay(option.slot.start_at)} · {formatRange(option.slot.start_at, option.slot.end_at)}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <span className="scoreboard text-2xl text-lime">{formatPaise(option.slot.price_paise ?? 0)}</span>
                {option.slot.labels.map((l) => (
                  <Pill key={l} tone="blue">
                    {l}
                  </Pill>
                ))}
                {!court && selected.available.length > 1 ? (
                  <span className="flex gap-1" role="group" aria-label="Choose court">
                    {selected.available.map((o) => (
                      <button
                        key={o.court.id}
                        type="button"
                        aria-pressed={o.court.id === option.court.id}
                        onClick={() => setChosenCourtId(o.court.id)}
                        className={clsx(
                          "min-h-9 rounded-lg border px-2.5 text-sm font-semibold",
                          o.court.id === option.court.id ? "border-lime text-lime" : "border-line text-mist",
                        )}
                      >
                        {o.court.name.replace("Badminton ", "")}
                      </button>
                    ))}
                  </span>
                ) : null}
              </div>
            </div>
            {facility.data?.online_booking_enabled === false ? (
              <div className="flex flex-col gap-2 sm:items-end">
                <p className="text-sm text-mist">Online booking opens soon. To book this slot, call or visit reception.</p>
                <div className="flex gap-2">
                  {facility.data.phone ? (
                    <a href={`tel:${facility.data.phone}`} className={buttonClass("primary", "lg")}>
                      Call to book
                    </a>
                  ) : null}
                  <ButtonLink to="/contact" variant="secondary" size="lg">
                    Contact
                  </ButtonLink>
                </div>
              </div>
            ) : (
              <Button size="lg" onClick={proceed} className="sm:min-w-48">
                Continue
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

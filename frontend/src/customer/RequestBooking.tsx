import { useMutation, useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import { CheckCircle2, MessageCircle, Phone, QrCode } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import {
  Button,
  Card,
  ErrorNotice,
  Field,
  Input,
  Notice,
  PhoneInput,
  Select,
  Skeleton,
  Tabs,
  buttonClass,
  normalizeIndianPhone,
} from "../design-system";
import { FACILITY_SLUG, api } from "../lib/api";
import { DESK_PHONE, digitsOf, telLink, waLink } from "../lib/contact";
import {
  addDays,
  dayLabel,
  dayNumber,
  durationLabel,
  formatDay,
  formatPaise,
  formatRange,
  ymdIST,
} from "../lib/format";
import { useAvailability, useFacility } from "../lib/queries";
import { REASON_LABEL, mergeSlots } from "../lib/slots";

interface Receipt {
  reference: string;
  start_at: string;
  end_at: string;
  duration_minutes: number;
  court_name: string | null;
  quoted_price_paise: number | null;
}

/**
 * Simple player page while online payment is off: pick a day, pick a time from a dropdown (free times only),
 * leave a name and number. The desk calls back and confirms — or the player calls / WhatsApps right away.
 */
export function RequestBooking() {
  const { courtSlug } = useParams();
  const [params] = useSearchParams();
  const qr = params.get("qr");
  const qc = useQueryClient();
  const facility = useFacility();
  const policy = facility.data?.policy;
  const courts = facility.data?.courts ?? [];
  const court = courts.find((c) => c.slug === courtSlug) ?? null;
  const deskPhone = facility.data?.phone || DESK_PHONE;

  const today = ymdIST();
  const [date, setDate] = useState(today);
  const [duration, setDuration] = useState(60);
  const [start, setStart] = useState("");
  const [courtId, setCourtId] = useState<string>(court?.id ?? "");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [done, setDone] = useState<Receipt | null>(null);

  useEffect(() => {
    if (policy && !policy.allowed_durations.includes(duration)) {
      setDuration(
        policy.allowed_durations.includes(60)
          ? 60
          : (policy.allowed_durations[0] ?? 60),
      );
    }
  }, [policy, duration]);
  useEffect(() => setCourtId(court?.id ?? ""), [court?.id]);

  const availability = useAvailability(date, duration, !!policy);
  const all = useMemo(
    () => mergeSlots(availability.data?.courts ?? [], courtId || null).filter((s) => s.options.some((o) => o.slot.reason !== "past")),
    [availability.data, courtId],
  );
  const free = all.filter((s) => s.available.length > 0);
  const chosen = free.find((s) => s.start_at === start) ?? null;
  // A time that was picked and then taken (or a day/duration change) drops out of the list: clear it.
  useEffect(() => {
    if (start && !chosen) setStart("");
  }, [start, chosen]);

  const days = useMemo(
    () =>
      Array.from({ length: (policy?.max_advance_days ?? 14) + 1 }, (_, i) =>
        addDays(today, i),
      ),
    [today, policy?.max_advance_days],
  );

  const phoneOk = digitsOf(phone).length === 10;
  const canSend = !!chosen && name.trim().length >= 2 && phoneOk;

  const send = useMutation({
    mutationFn: () =>
      api<Receipt>(`/public/facilities/${FACILITY_SLUG}/booking-requests`, {
        method: "POST",
        body: {
          name: name.trim(),
          phone: normalizeIndianPhone(phone),
          start_at: start,
          duration_minutes: duration,
          court_id: courtId || null,
          note: note.trim() || null,
          source: qr ? "qr" : "online",
        },
      }),
    onSuccess: (r) => setDone(r),
    onError: () => void qc.invalidateQueries({ queryKey: ["availability"] }),
  });

  const slotText = chosen
    ? `${formatDay(chosen.start_at)}, ${formatRange(chosen.start_at, chosen.end_at)}${court ? ` on ${court.name}` : ""}`
    : "";
  const hello = `Hi Smash It Up, this is ${name.trim() || "a player"}. I'd like to book ${slotText || "a court"} (${durationLabel(duration)}).`;

  if (done) {
    const when = `${formatDay(done.start_at)}, ${formatRange(done.start_at, done.end_at)}`;
    return (
      <div className="mx-auto flex max-w-xl flex-col gap-5">
        <div className="flex items-center gap-3">
          <CheckCircle2 className="size-10 text-lime" aria-hidden />
          <h1 className="display text-4xl">Request sent</h1>
        </div>
        <Card className="flex flex-col gap-2 p-5">
          <p className="text-lg font-semibold">{when}</p>
          <p className="text-mist">
            {durationLabel(done.duration_minutes)}
            {done.court_name ? ` · ${done.court_name}` : ""}
            {done.quoted_price_paise !== null
              ? ` · ${formatPaise(done.quoted_price_paise)}`
              : ""}
          </p>
          <p className="text-sm text-fog">Reference {done.reference}</p>
        </Card>
        <p className="text-mist">
          Our desk will call you on{" "}
          <b className="text-chalk">{normalizeIndianPhone(phone)}</b> to
          confirm. Your slot is confirmed only after that call. Want it sooner?
          Reach us directly.
        </p>
        <div className="flex flex-wrap gap-2">
          <a href={telLink(deskPhone)} className={buttonClass("primary", "lg")}>
            <Phone className="size-5" aria-hidden /> Call us
          </a>
          <a
            href={waLink(
              deskPhone,
              `Hi Smash It Up, I just sent request ${done.reference} for ${when}.`,
            )}
            className={buttonClass("secondary", "lg")}
            target="_blank"
            rel="noreferrer"
          >
            <MessageCircle className="size-5" aria-hidden /> WhatsApp
          </a>
        </div>
        <Button
          variant="ghost"
          onClick={() => {
            setDone(null);
            setStart("");
          }}
        >
          Request another time
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="display text-5xl">Book a court</h1>
        {qr && court ? (
          <p className="inline-flex items-center gap-2 text-mist">
            <QrCode className="size-4 text-lime" aria-hidden /> You scanned the
            code on {court.name}.
          </p>
        ) : (
          <p className="text-mist">
            Pick a time and we'll call you to confirm. Or reach us right now:
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <a href={telLink(deskPhone)} className={buttonClass("primary", "md")}>
            <Phone className="size-4" aria-hidden /> Call {digitsOf(deskPhone)}
          </a>
          <a
            href={waLink(deskPhone, hello)}
            className={buttonClass("secondary", "md")}
            target="_blank"
            rel="noreferrer"
          >
            <MessageCircle className="size-4" aria-hidden /> WhatsApp
          </a>
        </div>
      </header>

      {facility.isPending ? (
        <Skeleton className="h-40" />
      ) : facility.isError ? (
        <ErrorNotice error={facility.error} />
      ) : (
        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSend && !send.isPending) send.mutate();
          }}
        >
          {courts.length > 1 ? (
            <Tabs
              label="Court"
              value={
                courtId
                  ? (courts.find((c) => c.id === courtId)?.slug ?? "any")
                  : "any"
              }
              onChange={(slug) =>
                setCourtId(courts.find((c) => c.slug === slug)?.id ?? "")
              }
              options={[
                { value: "any", label: "Any court" },
                ...courts.map((c) => ({
                  value: c.slug,
                  label: c.name.replace("Badminton ", ""),
                })),
              ]}
            />
          ) : null}

          <div
            role="group"
            aria-label="Day"
            className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1"
          >
            {days.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={d === date}
                onClick={() => {
                  setDate(d);
                  setStart("");
                }}
                className={clsx(
                  "flex min-w-16 snap-start flex-col items-center rounded-xl border px-3 py-2 transition-colors",
                  d === date
                    ? "border-lime bg-lime text-night"
                    : "border-line bg-court text-chalk hover:border-mist/50",
                )}
              >
                <span className="text-xs font-semibold">
                  {dayLabel(d, today)}
                </span>
                <span className="scoreboard text-2xl leading-tight">
                  {dayNumber(d)}
                </span>
              </button>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="How long">
              {(p) => (
                <Select
                  {...p}
                  value={duration}
                  onChange={(e) => {
                    setDuration(Number(e.target.value));
                    setStart("");
                  }}
                >
                  {(policy?.allowed_durations ?? [60]).map((m) => (
                    <option key={m} value={m}>
                      {durationLabel(m)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field
              label="Time"
              hint={
                availability.isPending
                  ? "Loading times…"
                  : free.length === 0
                    ? `No free times on ${formatDay(date)}. Try another day, or call us.`
                    : `${free.length} free · ${all.length - free.length} already booked (greyed out)`
              }
            >
              {(p) => (
                <Select
                  {...p}
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                  disabled={free.length === 0}
                >
                  <option value="">
                    {free.length ? "Choose a time" : "No free times"}
                  </option>
                  {all.map((s) => {
                    const open = s.available.length > 0;
                    const why = REASON_LABEL[s.options[0]?.slot.reason ?? ""] ?? "Booked";
                    return (
                      <option key={s.start_at} value={s.start_at} disabled={!open}>
                        {formatRange(s.start_at, s.end_at)}
                        {open
                          ? `${s.price_paise !== null ? ` · ${formatPaise(s.price_paise)}` : ""}${!courtId && s.options.length > 1 && s.available.length < s.options.length ? ` · ${s.available.length} court left` : ""}`
                          : ` · ${why}`}
                      </option>
                    );
                  })}
                </Select>
              )}
            </Field>
          </div>

          <Field label="Your name">
            {(p) => (
              <Input
                {...p}
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
              />
            )}
          </Field>
          <Field
            label="Mobile number"
            hint="We'll call or WhatsApp you on this number."
          >
            {(p) => <PhoneInput {...p} value={phone} onChange={setPhone} />}
          </Field>
          <Field label="Anything we should know? (optional)">
            {(p) => (
              <Input
                {...p}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={500}
                placeholder="Number of players, rackets needed…"
              />
            )}
          </Field>

          {send.isError ? <ErrorNotice error={send.error} /> : null}
          <Notice
            tone="blue"
            title="This is a request, not a confirmed booking"
          >
            We confirm by phone, and payment is at the desk.
          </Notice>
          <Button
            type="submit"
            size="lg"
            disabled={!canSend}
            loading={send.isPending}
          >
            Send request
          </Button>
        </form>
      )}
    </div>
  );
}

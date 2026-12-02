import { useMutation, useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import { CircleCheck, MessageCircle, Search } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Button, ButtonLink, Card, ErrorNotice, Field, Input, PhoneInput, Skeleton, buttonClass, normalizeIndianPhone } from "../design-system";
import { api, can, newIdempotencyKey, useSession } from "../lib/api";
import { waLink } from "../lib/contact";
import { bookingMessage } from "../lib/messages";
import { addDays, courtLabel, dayLabel, durationLabel, formatPaise, formatRange, formatTime, rupeesToPaise, ymdIST } from "../lib/format";
import { useAdminAvailability, useCustomerSearch, useFacility } from "../lib/queries";
import { currentOrNextSlot } from "../lib/slots";
import type { AdminBooking, Customer } from "../lib/types";
import { useQuickAction } from "./actions";

type PayMethod = "cash" | "upi" | "card" | "pay_later";

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`step-${n}`} className="flex gap-4">
      <span className="scoreboard w-8 shrink-0 text-4xl leading-none text-lime" aria-hidden>
        {n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <h2 id={`step-${n}`} className="text-lg font-bold">
          {title}
        </h2>
        {children}
      </div>
    </section>
  );
}

export function WalkInPage() {
  const [params] = useSearchParams();
  const session = useSession("staff");
  const facility = useFacility();
  const qc = useQueryClient();
  const today = ymdIST();
  const [date, setDate] = useState(today);
  const [duration, setDuration] = useState(60);
  const [courtId, setCourtId] = useState<string | null>(params.get("court"));
  const [start, setStart] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [method, setMethod] = useState<PayMethod>("cash");
  const [reference, setReference] = useState("");
  const [customPrice, setCustomPrice] = useState("");
  const [intentKey, setIntentKey] = useState(newIdempotencyKey);
  const [created, setCreated] = useState<AdminBooking | null>(null);

  const availability = useAdminAvailability(date, duration);
  const courts = availability.data?.courts ?? [];
  const court = courts.find((c) => c.court.id === courtId) ?? courts[0] ?? null;
  const slots = useMemo(() => court?.slots ?? [], [court]);
  const slot = slots.find((s) => s.start_at === start) ?? null;
  const search = useCustomerSearch(customer ? "" : phone || name);
  const canOverride = can(session, "bookings.override");

  const stale = availability.isPlaceholderData; // previous day's grid while the new one loads
  // Default to the current grid slot (reception books "now" most of the time), and re-pick
  // whenever the grid changes underneath the selection (new day, duration or court).
  useEffect(() => {
    if (stale) return;
    if (!start || !slots.some((s) => s.start_at === start)) setStart(currentOrNextSlot(slots)?.start_at ?? null);
  }, [slots, start, stale]);

  const price = customPrice ? rupeesToPaise(customPrice) : (slot?.price_paise ?? null);
  const book = useMutation({
    mutationFn: () =>
      api<AdminBooking>("/admin/bookings", {
        method: "POST",
        audience: "staff",
        idempotencyKey: intentKey,
        body: {
          court_id: court?.court.id,
          start_at: start,
          duration_minutes: duration,
          source: "reception",
          customer_id: customer?.id ?? null,
          phone: customer ? null : phone.trim() ? normalizeIndianPhone(phone) : null,
          name: customer ? null : name.trim() || null,
          payment: { method, reference: reference.trim() || null },
          price_override_paise: customPrice ? price : null,
        },
      }),
    onSuccess: async (b) => {
      setCreated(b);
      await qc.invalidateQueries({ queryKey: ["admin"] });
    },
  });
  const quick = useQuickAction();

  function reset() {
    setCreated(null);
    setStart(null);
    setPhone("");
    setName("");
    setCustomer(null);
    setReference("");
    setCustomPrice("");
    setMethod("cash");
    setIntentKey(newIdempotencyKey());
    book.reset();
  }

  if (created) {
    const startsSoon = new Date(created.start_at).getTime() - Date.now() < 30 * 60_000;
    return (
      <div className="mx-auto flex max-w-xl flex-col gap-5">
        <Card className="rise-in flex flex-col gap-3 p-6">
          <div className="flex items-center gap-3">
            <CircleCheck className="size-8 text-lime" aria-hidden />
            <h1 className="display text-4xl">Booked</h1>
          </div>
          <p className="scoreboard text-5xl text-lime" data-testid="walkin-reference">
            {created.reference}
          </p>
          <p className="text-lg">
            {created.court.name} · {formatRange(created.start_at, created.end_at)} · {created.customer_name ?? "Walk-in guest"}
          </p>
          <p className="text-mist">
            {formatPaise(created.total_paise)} · {created.payment_status === "paid" ? `paid by ${method.toUpperCase()}` : "to be collected"}
          </p>
          <ErrorNotice error={quick.error} />
          <div className="flex flex-wrap gap-2 pt-2">
            {created.status === "confirmed" && startsSoon ? (
              <Button
                loading={quick.isPending}
                onClick={() => quick.mutate({ id: created.id, action: "check-in" }, { onSuccess: (b) => setCreated(b) })}
              >
                Check in now
              </Button>
            ) : null}
            {created.customer_phone ? (
              <a
                className={buttonClass("secondary", "md")}
                href={waLink(created.customer_phone, bookingMessage("confirmed", created))}
                target="_blank"
                rel="noreferrer"
              >
                <MessageCircle className="size-4" aria-hidden /> Send confirmation
              </a>
            ) : null}
            <Button variant="secondary" onClick={reset}>
              New walk-in
            </Button>
            <ButtonLink to="/admin" variant="ghost">
              Live courts
            </ButtonLink>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-7">
      <header>
        <h1 className="display text-5xl">Walk-in booking</h1>
        <p className="text-mist">Court, time, player, payment.</p>
      </header>

      <Step n={1} title="Court and time">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Court">
          {courts.map((c) => (
            <button
              key={c.court.id}
              type="button"
              aria-pressed={court?.court.id === c.court.id}
              onClick={() => {
                setCourtId(c.court.id);
                setStart(null);
              }}
              className={clsx(
                "min-h-12 rounded-xl border px-5 font-semibold",
                court?.court.id === c.court.id ? "border-lime bg-lime text-night" : "border-line text-mist hover:text-chalk",
              )}
            >
              {c.court.name}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {[0, 1, 2].map((offset) => {
            const d = addDays(today, offset);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={d === date}
                onClick={() => {
                  setDate(d);
                  setStart(null);
                }}
                className={clsx("min-h-11 rounded-full border px-4 text-sm font-semibold", d === date ? "border-electric bg-electric/15" : "border-line text-mist")}
              >
                {dayLabel(d, today)}
              </button>
            );
          })}
          {(facility.data?.policy.allowed_durations ?? [60, 90, 120]).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={m === duration}
              onClick={() => {
                setDuration(m);
                setStart(null);
              }}
              className={clsx("min-h-11 rounded-full border px-4 text-sm font-semibold", m === duration ? "border-lime text-lime" : "border-line text-mist")}
            >
              {durationLabel(m)}
            </button>
          ))}
        </div>
        {availability.isPending ? (
          <Skeleton className="h-24" />
        ) : (
          <div role="group" aria-label="Start time" aria-busy={stale} className={clsx("grid grid-cols-3 gap-2 sm:grid-cols-6", stale && "opacity-50")}>
            {slots.map((s) => (
              <button
                key={s.start_at}
                type="button"
                disabled={!s.available || stale}
                aria-pressed={s.start_at === start}
                onClick={() => setStart(s.start_at)}
                className={clsx(
                  "min-h-14 rounded-xl border px-1.5 text-left",
                  s.start_at === start ? "border-lime bg-lime text-night" : s.available ? "border-line hover:border-lime/60" : "border-line/40 text-fog line-through",
                )}
              >
                <span className="scoreboard block text-lg leading-tight">{formatTime(s.start_at)}</span>
                <span className="text-xs">{s.available ? formatPaise(s.price_paise ?? 0) : s.reason}</span>
              </button>
            ))}
          </div>
        )}
      </Step>

      <Step n={2} title="Player">
        {customer ? (
          <div className="flex items-center justify-between rounded-xl border border-lime/50 bg-lime/5 px-4 py-3">
            <div>
              <p className="font-semibold">{customer.full_name ?? "Unnamed customer"}</p>
              <p className="text-sm text-mist">{customer.phone_e164}</p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setCustomer(null)}>
              Change
            </Button>
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Mobile (optional)" hint="Search existing players or add a new one.">
                {(p) => <PhoneInput {...p} value={phone} onChange={setPhone} />}
              </Field>
              <Field label="Name">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="off" />}</Field>
            </div>
            {search.data && search.data.items.length > 0 ? (
              <ul className="flex flex-col gap-1" aria-label="Matching players">
                {search.data.items.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => setCustomer(c)}
                      className="flex w-full items-center gap-3 rounded-xl border border-line px-3 py-2 text-left hover:border-lime/60"
                    >
                      <Search className="size-4 text-fog" aria-hidden />
                      <span className="font-semibold">{c.full_name ?? "Unnamed"}</span>
                      <span className="text-sm text-mist">{c.phone_e164}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        )}
      </Step>

      <Step n={3} title="Payment">
        <div role="group" aria-label="Payment method" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(
            [
              ["cash", "Cash"],
              ["upi", "UPI"],
              ["card", "Card"],
              ["pay_later", "Pay later"],
            ] as [PayMethod, string][]
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={method === value}
              onClick={() => setMethod(value)}
              className={clsx("min-h-12 rounded-xl border font-semibold", method === value ? "border-lime bg-lime/10 text-lime" : "border-line text-mist")}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {method === "upi" || method === "card" ? (
            <Field label={method === "upi" ? "UPI reference (optional)" : "Card slip no. (optional)"}>
              {(p) => <Input {...p} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} />}
            </Field>
          ) : null}
          {canOverride ? (
            <Field label="Custom price ₹ (manager)" hint="Leave empty to use the listed price.">
              {(p) => <Input {...p} inputMode="decimal" value={customPrice} onChange={(e) => setCustomPrice(e.target.value)} />}
            </Field>
          ) : null}
        </div>
      </Step>

      <Step n={4} title="Confirm">
        <ErrorNotice error={book.error} />
        <Button
          size="lg"
          loading={book.isPending}
          disabled={stale || !court || !slot || price === null || (!customer && !name.trim() && !phone.trim())}
          onClick={() => book.mutate()}
        >
          {slot && court
            ? `Book ${courtLabel(court.court.name)} · ${formatRange(slot.start_at, slot.end_at)} · ${formatPaise(price ?? 0)} ${method === "pay_later" ? "(pay later)" : method === "cash" ? "cash" : method.toUpperCase()}`
            : "Pick a time"}
        </Button>
        {!customer && !name.trim() && !phone.trim() ? <p className="text-sm text-fog">Add a name or mobile number.</p> : null}
        <p className="text-sm text-fog">
          Need a different day? Use <Link to="/admin/bookings" className="text-electric underline">Bookings</Link> or the customer booking page.
        </p>
      </Step>
    </div>
  );
}

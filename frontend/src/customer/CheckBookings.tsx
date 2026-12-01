import { useMutation } from "@tanstack/react-query";
import { CalendarCheck, MessageCircle, Phone, Search } from "lucide-react";
import { useState } from "react";
import {
  Button,
  Card,
  EmptyState,
  ErrorNotice,
  Field,
  Notice,
  Pill,
  PhoneInput,
  buttonClass,
  normalizeIndianPhone,
} from "../design-system";
import { FACILITY_SLUG, api } from "../lib/api";
import { DESK_PHONE, digitsOf, telLink, waLink } from "../lib/contact";
import {
  durationLabel,
  formatDay,
  formatPaise,
  formatRange,
} from "../lib/format";
import { useFacility } from "../lib/queries";

interface Row {
  kind: "booking" | "request";
  reference: string;
  court_name: string | null;
  start_at: string;
  end_at: string;
  duration_minutes: number;
  status: string;
  due_paise: number | null;
}

interface Lookup {
  phone_masked: string;
  rows: Row[];
}

const STATUS: Record<string, { label: string; tone: "ok" | "lime" | "blue" }> =
  {
    confirmed: { label: "Booked", tone: "ok" },
    checked_in: { label: "Playing now", tone: "ok" },
    new: { label: "We'll call you", tone: "blue" },
    contacted: { label: "We called you", tone: "blue" },
  };

/**
 * "Check my booking" without a one-time code: the player types the number they booked with and sees their own
 * upcoming slots. Deliberately shows nothing that would identify them to someone guessing numbers.
 */
export function CheckBookings() {
  const facility = useFacility();
  const deskPhone = facility.data?.phone || DESK_PHONE;
  const [phone, setPhone] = useState("");
  const [result, setResult] = useState<Lookup | null>(null);
  const ok = digitsOf(phone).length === 10;

  const find = useMutation({
    mutationFn: () =>
      api<Lookup>(`/public/facilities/${FACILITY_SLUG}/my-bookings`, {
        method: "POST",
        body: { phone: normalizeIndianPhone(phone) },
      }),
    onSuccess: setResult,
  });

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="display text-5xl">My bookings</h1>
        <p className="text-mist">
          Type the number you booked with. No code needed.
        </p>
      </header>

      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok && !find.isPending) find.mutate();
        }}
      >
        <Field label="Your mobile number">
          {(p) => <PhoneInput {...p} value={phone} onChange={setPhone} />}
        </Field>
        {find.isError ? <ErrorNotice error={find.error} /> : null}
        <Button type="submit" size="lg" disabled={!ok} loading={find.isPending}>
          <Search className="size-5" aria-hidden /> Show my bookings
        </Button>
      </form>

      {result ? (
        result.rows.length === 0 ? (
          <EmptyState title="Nothing found for that number">
            Check the number, or call us — we may have booked you under a
            different one.
          </EmptyState>
        ) : (
          <>
            <p className="text-sm text-fog">
              Showing slots for {result.phone_masked}
            </p>
            <ul className="flex flex-col gap-3">
              {result.rows.map((r) => (
                <li key={`${r.kind}-${r.reference}`}>
                  <Card className="flex flex-col gap-1 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="text-lg font-semibold">
                        {formatDay(r.start_at)},{" "}
                        {formatRange(r.start_at, r.end_at)}
                      </p>
                      <Pill tone={STATUS[r.status]?.tone ?? "muted"}>
                        {STATUS[r.status]?.label ?? r.status}
                      </Pill>
                    </div>
                    <p className="text-mist">
                      {r.court_name ?? "Court to be decided"} ·{" "}
                      {durationLabel(r.duration_minutes)}
                      {r.due_paise !== null
                        ? r.kind === "booking"
                          ? r.due_paise > 0
                            ? ` · ${formatPaise(r.due_paise)} to pay at the desk`
                            : " · paid"
                          : ` · about ${formatPaise(r.due_paise)}`
                        : ""}
                    </p>
                    <p className="text-sm text-fog">{r.reference}</p>
                  </Card>
                </li>
              ))}
            </ul>
            <Notice tone="blue" title="Need to change or cancel?">
              Call or WhatsApp us and we'll sort it out.
            </Notice>
          </>
        )
      ) : (
        <Card className="flex items-start gap-3 p-4">
          <CalendarCheck
            className="mt-0.5 size-5 shrink-0 text-lime"
            aria-hidden
          />
          <p className="text-sm text-mist">
            You'll see slots that are coming up, whether they're booked or still
            waiting for our call.
          </p>
        </Card>
      )}

      <div className="flex flex-wrap gap-2">
        <a href={telLink(deskPhone)} className={buttonClass("secondary", "md")}>
          <Phone className="size-4" aria-hidden /> Call {digitsOf(deskPhone)}
        </a>
        <a
          href={waLink(
            deskPhone,
            "Hi Smash It Up, I'd like to check my booking.",
          )}
          className={buttonClass("ghost", "md")}
          target="_blank"
          rel="noreferrer"
        >
          <MessageCircle className="size-4" aria-hidden /> WhatsApp
        </a>
      </div>
    </div>
  );
}

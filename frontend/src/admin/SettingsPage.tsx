import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button, Card, ErrorNotice, Field, Input, Skeleton, useToast } from "../design-system";
import { api } from "../lib/api";
import { durationLabel } from "../lib/format";
import { usePolicy } from "../lib/queries";
import type { BookingPolicy } from "../lib/types";

const DURATION_CHOICES = [30, 60, 90, 120, 150, 180];

export function SettingsPage() {
  const policy = usePolicy();
  const qc = useQueryClient();
  const toast = useToast();
  const [draft, setDraft] = useState<BookingPolicy | null>(null);
  useEffect(() => {
    if (policy.data && !draft) setDraft(policy.data);
  }, [policy.data, draft]);

  const save = useMutation({
    mutationFn: (body: BookingPolicy) => api<BookingPolicy>("/admin/settings/booking-policy", { method: "PUT", audience: "staff", body }),
    onSuccess: async (p) => {
      setDraft(p);
      await qc.invalidateQueries();
      toast({ tone: "ok", title: "Booking rules saved" });
    },
  });

  if (policy.isPending || !draft) return <Skeleton className="h-64" />;
  if (policy.isError) return <ErrorNotice error={policy.error} />;

  const num = (key: keyof BookingPolicy) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setDraft({ ...draft, [key]: Number(e.target.value) } as BookingPolicy);

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <h1 className="display text-5xl">Settings</h1>
      <h2 className="text-xl font-semibold">Booking rules</h2>
      <Card className="flex flex-col gap-5 p-5">
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-mist">Session lengths players can book</legend>
          <div className="flex flex-wrap gap-2">
            {DURATION_CHOICES.map((d) => {
              const on = draft.allowed_durations.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      allowed_durations: on ? draft.allowed_durations.filter((x) => x !== d) : [...draft.allowed_durations, d].sort((a, b) => a - b),
                    })
                  }
                  className={on ? "min-h-11 rounded-full border border-lime px-4 font-semibold text-lime" : "min-h-11 rounded-full border border-line px-4 text-fog"}
                >
                  {durationLabel(d)}
                </button>
              );
            })}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Hold time while paying (minutes)">{(p) => <Input {...p} type="number" min={2} max={60} value={draft.hold_minutes} onChange={num("hold_minutes")} />}</Field>
          <Field label="Book up to (days ahead)">{(p) => <Input {...p} type="number" min={0} max={180} value={draft.max_advance_days} onChange={num("max_advance_days")} />}</Field>
          <Field label="Full-refund window (hours before start)" hint="Cancel this early or earlier → the refund below. 24 = one day.">
            {(p) => (
              <Input
                {...p}
                type="number"
                min={0}
                step={1}
                value={Math.round(draft.cancellation_cutoff_minutes / 60)}
                onChange={(e) => setDraft({ ...draft, cancellation_cutoff_minutes: Math.max(0, Number(e.target.value)) * 60 })}
              />
            )}
          </Field>
          <Field label="Refund if cancelled in time (%)">{(p) => <Input {...p} type="number" min={0} max={100} value={draft.refund_percent_before_cutoff} onChange={num("refund_percent_before_cutoff")} />}</Field>
          <Field label="Refund if cancelled later (%)" hint="Cannot be higher than the refund above. 0 = no refund.">
            {(p) => <Input {...p} type="number" min={0} max={100} value={draft.refund_percent_after_cutoff} onChange={num("refund_percent_after_cutoff")} />}
          </Field>
          <Field label="Check-in opens (minutes before start)">
            {(p) => <Input {...p} type="number" min={0} max={240} value={draft.checkin_opens_minutes_before} onChange={num("checkin_opens_minutes_before")} />}
          </Field>
          <Field label="No-show after (minutes late)">{(p) => <Input {...p} type="number" min={0} max={120} value={draft.no_show_grace_minutes} onChange={num("no_show_grace_minutes")} />}</Field>
          <Field label="Holds per player at once">
            {(p) => <Input {...p} type="number" min={1} max={10} value={draft.max_active_holds_per_customer} onChange={num("max_active_holds_per_customer")} />}
          </Field>
          <Field label="GST rate (%)" hint="Prices are shown GST-inclusive.">
            {(p) => (
              <Input {...p} type="number" min={0} max={28} step={0.5} value={draft.gst_rate_bps / 100} onChange={(e) => setDraft({ ...draft, gst_rate_bps: Math.round(Number(e.target.value) * 100) })} />
            )}
          </Field>
        </div>
        {(
          [
            ["customer_can_reschedule", "Players can move bookings online (same price only)"],
            ["late_cancellation_allowed", "Players can still cancel after the cutoff (frees the court; later-cancellation refund applies)"],
            ["assume_attended_if_not_checked_in", "Treat unchecked bookings as played when the session ends"],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="flex min-h-11 items-center gap-3">
            <input type="checkbox" className="size-5 accent-[var(--color-lime)]" checked={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })} />
            <span>{label}</span>
          </label>
        ))}
        <ErrorNotice error={save.error} />
        <div className="flex gap-2">
          <Button loading={save.isPending} disabled={!draft.allowed_durations.length} onClick={() => save.mutate(draft)}>
            Save rules
          </Button>
          <Button variant="ghost" onClick={() => setDraft(policy.data)}>
            Discard changes
          </Button>
        </div>
      </Card>
      <VenueCard />
    </div>
  );
}

interface Venue {
  name: string;
  legal_name: string | null;
  phone: string | null;
  email: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  latitude: number | null;
  longitude: number | null;
  gstin: string | null;
}

const VENUE_FIELDS: [keyof Venue, string, string?][] = [
  ["name", "Venue name"],
  ["phone", "Phone (players see 'Call to book')", "tel"],
  ["email", "Email", "email"],
  ["address_line1", "Address line 1"],
  ["address_line2", "Address line 2"],
  ["city", "City"],
  ["state", "State"],
  ["postal_code", "PIN code"],
  ["legal_name", "Legal name (receipts)"],
  ["gstin", "GSTIN (if registered)"],
];

/** "12.5141592, 76.8805847" or a Google Maps link containing the coordinates. Empty clears the pin. */
export function parsePin(text: string): { latitude: number | null; longitude: number | null } | null {
  const s = text.trim();
  if (!s) return { latitude: null, longitude: null };
  const m = s.match(/(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/);
  if (!m) return null;
  const latitude = Number(m[1]);
  const longitude = Number(m[2]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

const pinText = (v: Venue) => (v.latitude != null && v.longitude != null ? `${v.latitude}, ${v.longitude}` : "");

function VenueCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const venue = useQuery({
    queryKey: ["admin", "venue"],
    queryFn: ({ signal }) => api<Venue>("/admin/settings/venue", { audience: "staff", signal }),
  });
  const [draft, setDraft] = useState<Venue | null>(null);
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  useEffect(() => {
    if (venue.data && !draft) {
      setDraft(venue.data);
      setPin(pinText(venue.data));
    }
  }, [venue.data, draft]);
  const save = useMutation({
    mutationFn: (body: Venue) => api<Venue>("/admin/settings/venue", { method: "PUT", audience: "staff", body }),
    onSuccess: async (v) => {
      setDraft(v);
      setPin(pinText(v));
      await qc.invalidateQueries();
      toast({ tone: "ok", title: "Venue details saved" });
    },
  });
  if (venue.isError) return <ErrorNotice error={venue.error} />;
  if (!draft) return <Skeleton className="h-48" />;
  return (
    <Card className="flex flex-col gap-4 p-5">
      <h2 className="text-xl font-semibold">Venue details</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        {VENUE_FIELDS.map(([key, label, type]) => (
          <Field key={key} label={label}>
            {(p) => (
              <Input
                {...p}
                type={type ?? "text"}
                value={(draft[key] as string | null) ?? ""}
                onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
              />
            )}
          </Field>
        ))}
        <Field label="Map pin (latitude, longitude): powers Get directions and the website map" error={pinError ?? undefined}>
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              placeholder="12.5141592, 76.8805847"
              value={pin}
              onChange={(e) => {
                setPin(e.target.value);
                setPinError(null);
              }}
            />
          )}
        </Field>
      </div>
      {save.isError ? <ErrorNotice error={save.error} /> : null}
      <div>
        <Button
          loading={save.isPending}
          onClick={() => {
            const coords = parsePin(pin);
            if (!coords) {
              setPinError("Enter it as latitude, longitude, e.g. 12.5141592, 76.8805847");
              return;
            }
            save.mutate({ ...draft, ...coords });
          }}
        >
          Save venue details
        </Button>
      </div>
    </Card>
  );
}

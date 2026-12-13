import { useQueries } from "@tanstack/react-query";
import { FACILITY_SLUG, api } from "../lib/api";
import { formatPaise, formatTime, ymdIST } from "../lib/format";
import { useCourtStatus, useFacility } from "../lib/queries";
import type { Availability, FacilityPublic } from "../lib/types";
import { SITE } from "./content";

/** Live business facts for marketing copy: booking system first, owner-confirmed fallback second. */
export interface Facts {
  courts: number;
  /** Cheapest court price per hour (paise), or null when the API is unreachable. */
  hourPaise: number | null;
  hourPaiseMax: number | null;
  /** Court price per allowed duration, cheapest slot of the day. */
  durationPrices: { minutes: number; paise: number | null }[];
  hoursText: string;
  /** Length of today's opening window in hours (owner: 5 am to 11 pm = 18). */
  openHours: number;
  durations: number[];
  maxAdvanceDays: number;
  cutoffMinutes: number;
  refundBefore: number;
  refundAfter: number;
  online: boolean;
  rescheduleOnline: boolean;
  rentalText: string;
  phone: string;
  address: string[];
  ready: boolean;
}

const DEFAULT_DURATIONS = [60, 90, 120];

function windowSpan(a: Availability | undefined): number | null {
  const windows = a?.courts.flatMap((c) => c.open_windows) ?? [];
  if (!windows.length) return null;
  const start = Math.min(...windows.map((w) => Date.parse(w.start_at)));
  const end = Math.max(...windows.map((w) => Date.parse(w.end_at)));
  return Math.round((end - start) / 3_600_000);
}

function windowText(a: Availability | undefined): string | null {
  const windows = a?.courts.flatMap((c) => c.open_windows) ?? [];
  const first = windows[0];
  if (!first) return null;
  const start = windows.reduce((m, w) => (w.start_at < m ? w.start_at : m), first.start_at);
  const end = windows.reduce((m, w) => (w.end_at > m ? w.end_at : m), first.end_at);
  return `${formatTime(start)} – ${formatTime(end)}`;
}

function prices(a: Availability | undefined): number[] {
  return (a?.courts ?? []).flatMap((c) => c.slots.map((s) => s.price_paise).filter((p): p is number => p != null && p > 0));
}

/** One availability call per duration, cached for 10 minutes: marketing pages never poll. */
export function usePriceGuide(durations: number[]) {
  const date = ymdIST();
  return useQueries({
    queries: durations.map((d) => ({
      queryKey: ["price-guide", FACILITY_SLUG, date, d],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api<Availability>(`/public/facilities/${FACILITY_SLUG}/availability?date=${date}&duration_minutes=${d}`, { signal }),
      staleTime: 10 * 60_000,
      retry: 1,
    })),
  });
}

export function buildFacts(f: FacilityPublic | undefined, guide: (Availability | undefined)[], durations: number[]): Facts {
  const hourly = guide[durations.indexOf(60)] ?? guide[0];
  const hourPrices = prices(hourly);
  const minutesOfHourly = hourly?.duration_minutes ?? 60;
  const perHour = (p: number) => Math.round((p * 60) / minutesOfHourly);
  return {
    courts: f?.courts.length || 2,
    hourPaise: hourPrices.length ? perHour(Math.min(...hourPrices)) : null,
    hourPaiseMax: hourPrices.length ? perHour(Math.max(...hourPrices)) : null,
    durationPrices: durations.map((minutes, i) => {
      const p = prices(guide[i]);
      return { minutes, paise: p.length ? Math.min(...p) : null };
    }),
    hoursText: windowText(hourly) ?? `${SITE.hours.open} – ${SITE.hours.close}`,
    openHours: windowSpan(hourly) ?? 18,
    durations,
    maxAdvanceDays: f?.policy.max_advance_days ?? 14,
    cutoffMinutes: f?.policy.cancellation_cutoff_minutes ?? 24 * 60,
    refundBefore: f?.policy.refund_percent_before_cutoff ?? 60,
    refundAfter: f?.policy.refund_percent_after_cutoff ?? 0,
    online: f?.online_booking_enabled ?? false,
    rescheduleOnline: Boolean(f?.online_booking_enabled && f.policy.customer_can_reschedule),
    rentalText: `${formatPaise(SITE.rentalRupeesPerPaddle * 100)}`,
    phone: f?.phone || SITE.phone,
    address: f?.address.length ? f.address : [...SITE.address],
    ready: Boolean(f),
  };
}

export function useFacts(): Facts {
  const facility = useFacility();
  const durations = facility.data?.policy.allowed_durations ?? DEFAULT_DURATIONS;
  const guide = usePriceGuide(durations);
  return buildFacts(
    facility.data,
    guide.map((q) => q.data),
    durations,
  );
}

/** Courts free right now, for the hero chip. */
export function useFreeCourts(): { free: number; total: number; ready: boolean; closed: boolean } {
  const status = useCourtStatus();
  const list = status.data ?? [];
  return {
    free: list.filter((s) => s.state === "available").length,
    total: list.length,
    ready: status.isSuccess,
    closed: list.length > 0 && list.every((s) => s.state === "closed"),
  };
}

export function phoneDisplay(phone: string): string {
  const d = phone.replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : phone;
}

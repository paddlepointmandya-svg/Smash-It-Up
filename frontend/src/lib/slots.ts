import type { CourtAvailability, CourtRef, Slot } from "./types";

export interface SlotOption {
  court: CourtRef;
  slot: Slot;
}

export interface MergedSlot {
  start_at: string;
  end_at: string;
  options: SlotOption[];
  available: SlotOption[];
  /** Lowest available price, or the lowest listed price if none available. */
  price_paise: number | null;
  labels: string[];
}

/** Merge per-court slots into one timeline keyed by start time (for the "Any court" view). */
export function mergeSlots(courts: CourtAvailability[], courtId?: string | null): MergedSlot[] {
  const byStart = new Map<string, MergedSlot>();
  for (const ca of courts) {
    if (courtId && ca.court.id !== courtId) continue;
    for (const slot of ca.slots) {
      const key = slot.start_at;
      let merged = byStart.get(key);
      if (!merged) {
        merged = { start_at: slot.start_at, end_at: slot.end_at, options: [], available: [], price_paise: null, labels: [] };
        byStart.set(key, merged);
      }
      merged.options.push({ court: ca.court, slot });
      if (slot.available) merged.available.push({ court: ca.court, slot });
    }
  }
  const out = [...byStart.values()].sort((a, b) => a.start_at.localeCompare(b.start_at));
  for (const m of out) {
    const pool = m.available.length ? m.available : m.options;
    const prices = pool.map((o) => o.slot.price_paise).filter((p): p is number => p !== null);
    m.price_paise = prices.length ? Math.min(...prices) : null;
    m.labels = [...new Set(pool.flatMap((o) => o.slot.labels))];
  }
  return out;
}

export type Period = "Morning" | "Afternoon" | "Evening";

export function periodOf(iso: string): Period {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(new Date(iso)),
  );
  if (hour < 12) return "Morning";
  if (hour < 17) return "Afternoon";
  return "Evening";
}

export function groupByPeriod(slots: MergedSlot[]): { period: Period; slots: MergedSlot[] }[] {
  const order: Period[] = ["Morning", "Afternoon", "Evening"];
  return order
    .map((period) => ({ period, slots: slots.filter((s) => periodOf(s.start_at) === period) }))
    .filter((g) => g.slots.length > 0);
}

/** Pick the option to book: the requested court if available, else the first available court. */
export function pickOption(slot: MergedSlot, preferredCourtId?: string | null): SlotOption | null {
  if (preferredCourtId) {
    const preferred = slot.available.find((o) => o.court.id === preferredCourtId);
    if (preferred) return preferred;
  }
  return slot.available[0] ?? null;
}

export const REASON_LABEL: Record<string, string> = {
  booked: "Booked",
  held: "On hold",
  blocked: "Maintenance",
  past: "Started",
  too_far: "Not open yet",
  no_price: "Unavailable",
  court_unavailable: "Unavailable",
};

/** First slot that contains "now" or starts after it — reception's default for walk-ins. */
export function currentOrNextSlot<T extends { start_at: string; end_at: string; available: boolean }>(
  slots: T[],
  now: number = Date.now(),
): T | null {
  const live = slots.filter((s) => s.available && new Date(s.end_at).getTime() > now);
  return live[0] ?? null;
}

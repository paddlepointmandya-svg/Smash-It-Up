import { describe, expect, it } from "vitest";
import { currentOrNextSlot, groupByPeriod, mergeSlots, periodOf, pickOption } from "../lib/slots";
import type { CourtAvailability, Slot } from "../lib/types";

const c1 = { id: "c1", name: "Badminton Court 1", slug: "court-1" } as CourtAvailability["court"];
const c2 = { id: "c2", name: "Badminton Court 2", slug: "court-2" } as CourtAvailability["court"];

function slot(start: string, end: string, over: Partial<Slot> = {}): Slot {
  return { start_at: start, end_at: end, available: true, reason: null, price_paise: 60_000, labels: ["Peak"], ...over };
}

function court(ref: CourtAvailability["court"], slots: Slot[]): CourtAvailability {
  return { court: ref, open_windows: [], slots, occupancy: [] };
}

const T18 = "2026-11-30T18:00:00+05:30";
const T19 = "2026-11-30T19:00:00+05:30";
const T20 = "2026-11-30T20:00:00+05:30";

describe("mergeSlots", () => {
  const data = [
    court(c1, [slot(T19, T20, { available: false, reason: "booked" }), slot(T18, T19)]),
    court(c2, [slot(T18, T19, { price_paise: 40_000, labels: ["Off-peak"] }), slot(T19, T20)]),
  ];

  it("merges courts into one timeline sorted by start time", () => {
    const merged = mergeSlots(data);
    expect(merged.map((m) => m.start_at)).toEqual([T18, T19]);
    expect(merged[0]?.options).toHaveLength(2);
    expect(merged[1]?.available.map((o) => o.court.id)).toEqual(["c2"]);
  });

  it("shows the lowest available price and the labels of bookable courts", () => {
    const [first, second] = mergeSlots(data);
    expect(first?.price_paise).toBe(40_000);
    expect(first?.labels).toEqual(["Peak", "Off-peak"]);
    expect(second?.price_paise).toBe(60_000);
  });

  it("filters to one court", () => {
    const merged = mergeSlots(data, "c1");
    expect(merged.every((m) => m.options.every((o) => o.court.id === "c1"))).toBe(true);
    expect(merged[1]?.available).toHaveLength(0);
  });

  it("falls back to listed prices when nothing is available", () => {
    const merged = mergeSlots([court(c1, [slot(T18, T19, { available: false, reason: "booked", price_paise: 60_000 })])]);
    expect(merged[0]?.price_paise).toBe(60_000);
    expect(merged[0]?.available).toHaveLength(0);
  });
});

describe("pickOption", () => {
  const [merged] = mergeSlots([court(c1, [slot(T18, T19)]), court(c2, [slot(T18, T19)])]);

  it("prefers the court the player chose", () => {
    expect(pickOption(merged!, "c2")?.court.id).toBe("c2");
  });

  it("falls back to the first free court", () => {
    expect(pickOption(merged!, "missing")?.court.id).toBe("c1");
    expect(pickOption(merged!)?.court.id).toBe("c1");
  });

  it("returns null when every court is taken", () => {
    const [taken] = mergeSlots([court(c1, [slot(T18, T19, { available: false, reason: "held" })])]);
    expect(pickOption(taken!, "c1")).toBeNull();
  });
});

describe("periods", () => {
  it("buckets by IST hour", () => {
    expect(periodOf("2026-11-30T06:00:00+05:30")).toBe("Morning");
    expect(periodOf("2026-11-30T11:59:00+05:30")).toBe("Morning");
    expect(periodOf("2026-11-30T12:00:00+05:30")).toBe("Afternoon");
    expect(periodOf("2026-11-30T17:00:00+05:30")).toBe("Evening");
    // 00:30Z is 06:00 IST
    expect(periodOf("2026-11-30T00:30:00Z")).toBe("Morning");
  });

  it("groups slots in day order and drops empty periods", () => {
    const merged = mergeSlots([court(c1, [slot(T18, T19), slot("2026-11-30T07:00:00+05:30", "2026-11-30T08:00:00+05:30")])]);
    const groups = groupByPeriod(merged);
    expect(groups.map((g) => g.period)).toEqual(["Morning", "Evening"]);
  });
});

describe("currentOrNextSlot", () => {
  const slots = [
    { start_at: T18, end_at: T19, available: true },
    { start_at: T19, end_at: T20, available: false },
    { start_at: T20, end_at: "2026-11-30T21:00:00+05:30", available: true },
  ];

  it("keeps the slot that is in progress", () => {
    expect(currentOrNextSlot(slots, Date.parse("2026-11-30T18:20:00+05:30"))?.start_at).toBe(T18);
  });

  it("skips taken slots and finished ones", () => {
    expect(currentOrNextSlot(slots, Date.parse("2026-11-30T19:05:00+05:30"))?.start_at).toBe(T20);
    expect(currentOrNextSlot(slots, Date.parse("2026-11-30T22:00:00+05:30"))).toBeNull();
  });
});

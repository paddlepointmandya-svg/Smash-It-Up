import { describe, expect, it } from "vitest";
import {
  addDays,
  dayLabel,
  durationLabel,
  formatCountdown,
  formatDay,
  formatPaise,
  formatRange,
  formatRate,
  formatTime,
  istInstant,
  minuteOfDayIST,
  minutesToClock,
  rupeesToPaise,
  secondsUntil,
  timeParts,
  ymdIST,
} from "../lib/format";

// vitest.config.ts runs this suite with TZ=America/Los_Angeles, so any accidental use of the
// host timezone instead of Asia/Kolkata shows up as a wrong hour or day.

describe("money", () => {
  it("formats whole rupees without decimals and keeps paise when present", () => {
    expect(formatPaise(60_000)).toBe("₹600");
    expect(formatPaise(12_345)).toBe("₹123.45");
    expect(formatPaise(0)).toBe("₹0");
  });

  it("uses Indian digit grouping", () => {
    expect(formatPaise(10_000_000)).toBe("₹1,00,000");
  });

  it("guards against non-numbers", () => {
    expect(formatPaise(Number.NaN)).toBe("—");
  });

  it("formats hourly rates", () => {
    expect(formatRate(40_000)).toBe("₹400/hr");
  });

  it("parses rupee input into integer paise without floating point drift", () => {
    expect(rupeesToPaise("600")).toBe(60_000);
    expect(rupeesToPaise("₹1,250.5")).toBe(125_050);
    expect(rupeesToPaise(" 0.10 ")).toBe(10);
    expect(rupeesToPaise("19.99")).toBe(1_999);
    expect(rupeesToPaise("12.345")).toBeNull();
    expect(rupeesToPaise("abc")).toBeNull();
    expect(rupeesToPaise("")).toBeNull();
  });
});

describe("time in Asia/Kolkata", () => {
  it("formats times in IST whatever the device timezone", () => {
    expect(formatTime("2026-11-29T12:30:00Z")).toBe("6:00 PM");
    expect(formatTime("2026-11-29T06:00:00+05:30")).toBe("6:00 AM");
    expect(timeParts("2026-11-29T18:30:00+05:30")).toEqual({ hm: "6:30", period: "PM" });
  });

  it("collapses the period when a range stays on one side of noon", () => {
    expect(formatRange("2026-11-29T18:00:00+05:30", "2026-11-29T19:30:00+05:30")).toBe("6:00–7:30 PM");
    expect(formatRange("2026-11-29T11:00:00+05:30", "2026-11-29T13:00:00+05:30")).toBe("11:00 AM–1:00 PM");
  });

  it("rolls the calendar day over at IST midnight, not UTC midnight", () => {
    expect(ymdIST(new Date("2026-11-29T18:29:00Z"))).toBe("2026-11-29");
    expect(ymdIST(new Date("2026-11-29T18:31:00Z"))).toBe("2026-11-30");
  });

  it("formats bare dates without shifting the day", () => {
    expect(formatDay("2026-11-29")).toBe("Sun, 29 Nov");
  });

  it("computes the IST minute of day for timelines", () => {
    expect(minuteOfDayIST("2026-11-29T00:30:00Z")).toBe(360);
    expect(minuteOfDayIST("2026-11-29T23:00:00+05:30")).toBe(1380);
  });

  it("builds IST instants for the API", () => {
    expect(istInstant("2026-11-29", "18:30")).toBe("2026-11-29T18:30:00+05:30");
    expect(new Date(istInstant("2026-11-29", "06:00")).toISOString()).toBe("2026-11-29T00:30:00.000Z");
  });
});

describe("calendar helpers", () => {
  it("adds days across month, year and leap-day boundaries", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("labels today, tomorrow and later days", () => {
    expect(dayLabel("2026-11-29", "2026-11-29")).toBe("Today");
    expect(dayLabel("2026-11-30", "2026-11-29")).toBe("Tomorrow");
    expect(dayLabel("2026-12-02", "2026-11-29")).toBe("Wed");
  });

  it("describes durations and clock minutes", () => {
    expect(durationLabel(30)).toBe("30 min");
    expect(durationLabel(60)).toBe("1 hr");
    expect(durationLabel(90)).toBe("1 hr 30 min");
    expect(minutesToClock(0)).toBe("12:00 AM");
    expect(minutesToClock(1020)).toBe("5:00 PM");
    expect(minutesToClock(1440)).toBe("midnight");
  });
});

describe("countdowns", () => {
  it("formats mm:ss and never goes negative", () => {
    expect(formatCountdown(605)).toBe("10:05");
    expect(formatCountdown(0)).toBe("0:00");
    const now = Date.parse("2026-11-29T12:00:00Z");
    expect(secondsUntil("2026-11-29T12:10:00Z", now)).toBe(600);
    expect(secondsUntil("2026-11-29T11:00:00Z", now)).toBe(0);
  });
});

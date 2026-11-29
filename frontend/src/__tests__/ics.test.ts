import { describe, expect, it } from "vitest";
import { buildIcs, foldLine } from "../lib/ics";

const event = {
  uid: "SIU-7K2M9Q@smashitup.in",
  title: "Badminton Court 1, Smash It Up",
  start: "2026-11-30T18:00:00+05:30",
  end: "2026-11-30T19:00:00+05:30",
  location: "Smash It Up; Ground floor",
  description: "Booking SIU-7K2M9Q\nShow the QR at reception.",
  url: "https://smashitup.example/booking/SIU-7K2M9Q?k=" + "x".repeat(80),
};

describe("buildIcs", () => {
  const ics = buildIcs(event, new Date("2026-11-29T10:00:00Z"));
  const lines = ics.split("\r\n");

  it("uses CRLF line endings and wraps one event", () => {
    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toContain("\n");
    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(ics).toContain("BEGIN:VEVENT");
    expect(ics).toContain("END:VCALENDAR");
  });

  it("writes start and end in UTC", () => {
    expect(ics).toContain("DTSTART:20261130T123000Z");
    expect(ics).toContain("DTEND:20261130T133000Z");
    expect(ics).toContain("DTSTAMP:20261129T100000Z");
  });

  it("escapes commas, semicolons and newlines in text", () => {
    expect(ics).toContain("SUMMARY:Badminton Court 1\\, Smash It Up");
    expect(ics).toContain("LOCATION:Smash It Up\\; Ground floor");
    expect(ics).toContain("DESCRIPTION:Booking SIU-7K2M9Q\\nShow the QR at reception.");
  });

  it("folds long lines to 75 octets", () => {
    const encoder = new TextEncoder();
    for (const line of lines) expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain(`URL:${event.url}`);
  });

  it("adds a one-hour reminder", () => {
    expect(ics).toContain("TRIGGER:-PT60M");
  });
});

describe("foldLine", () => {
  it("never splits a multi-byte character", () => {
    const line = `SUMMARY:${"₹".repeat(40)}`;
    const folded = foldLine(line);
    expect(folded.replace(/\r\n /g, "")).toBe(line);
    for (const part of folded.split("\r\n")) expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75);
  });
});

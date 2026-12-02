import { describe, expect, it } from "vitest";
import { bookingMessage } from "../lib/messages";

const b = {
  reference: "SIU-ABC123",
  start_at: "2026-12-03T12:30:00Z", // 6:00 PM IST
  end_at: "2026-12-03T13:30:00Z",
  court: { name: "Court 1" },
  balance_paise: 40_000,
  customer_name: "Asha Rao",
};

describe("WhatsApp messages the desk sends", () => {
  it("confirms with the slot, reference and what is still to pay", () => {
    const m = bookingMessage("confirmed", b);
    expect(m).toContain("Hi Asha,");
    expect(m).toContain("Court 1 · Thursday, 3 December 2026 · 6:00–7:00 PM");
    expect(m).toContain("Booking SIU-ABC123");
    expect(m).toContain("₹400 to pay at the desk.");
  });

  it("says paid in full when nothing is owed, and strips a sport left in the court name", () => {
    const m = bookingMessage("confirmed", {
      ...b,
      balance_paise: 0,
      court: { name: "Badminton Court 2" },
    });
    expect(m).toContain("Paid in full");
    expect(m).toContain("Court 2 ·");
    expect(m).not.toContain("Badminton");
  });

  it("greets a walk-in without a name, and covers reminders and cancellations", () => {
    expect(bookingMessage("reminder", { ...b, customer_name: null })).toContain(
      "Hi there,",
    );
    expect(bookingMessage("reminder", b)).toContain("See you on court!");
    expect(bookingMessage("cancelled", b)).toContain("is cancelled");
  });
});

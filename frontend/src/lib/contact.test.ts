import { describe, expect, it } from "vitest";
import { DESK_PHONE, digitsOf, telLink, waLink } from "./contact";

describe("desk contact links", () => {
  it("keeps the last 10 digits whatever the format", () => {
    expect(digitsOf("+91 89045 34545")).toBe("8904534545");
    expect(digitsOf(DESK_PHONE)).toBe("8904534545");
  });
  it("builds tel and WhatsApp links with the message encoded", () => {
    expect(telLink("8904534545")).toBe("tel:+918904534545");
    expect(waLink("+918904534545", "Hi, 6 PM?")).toBe(
      "https://wa.me/918904534545?text=Hi%2C%206%20PM%3F",
    );
  });
});

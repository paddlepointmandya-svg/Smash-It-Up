import { describe, expect, it } from "vitest";
import { courtLabel, courtsLine, sportLabel } from "../lib/format";

describe("sport is data, not copy", () => {
  it("labels known sports and falls back for new ones", () => {
    expect(sportLabel("pickleball")).toBe("Pickleball");
    expect(sportLabel("badminton")).toBe("Badminton");
    expect(sportLabel("box_cricket")).toBe("Box cricket");
  });

  it("strips a sport left in older court names", () => {
    expect(courtLabel("Badminton Court 1")).toBe("Court 1");
    expect(courtLabel("Pickleball Court 2")).toBe("Court 2");
    expect(courtLabel("Court 1")).toBe("Court 1");
    expect(courtLabel("Centre Court")).toBe("Centre Court");
  });

  it("names the sport only while every court shares one", () => {
    const pb = { sport: "pickleball" };
    expect(courtsLine([pb, pb])).toBe("Two pickleball courts");
    expect(courtsLine([pb])).toBe("One pickleball court");
    expect(courtsLine([pb, { sport: "badminton" }])).toBe("Two courts");
    expect(courtsLine([])).toBe("0 courts");
  });
});

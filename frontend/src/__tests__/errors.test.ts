import { describe, expect, it } from "vitest";
import { ApiError, parseError } from "../lib/api";
import { errorCode, friendlyError } from "../lib/errors";

describe("friendlyError", () => {
  it("maps known codes to player-facing copy", () => {
    const f = friendlyError(new ApiError(409, "slot_unavailable", "Slot overlaps an existing booking"));
    expect(f.title).toBe("That slot was just taken");
    expect(f.message).toMatch(/pick another slot/i);
    expect(f.code).toBe("slot_unavailable");
  });

  it("counts remaining OTP attempts with correct plurals", () => {
    expect(friendlyError(new ApiError(400, "otp_invalid", "x", { attempts_remaining: 2 })).message).toBe("2 attempts left.");
    expect(friendlyError(new ApiError(400, "otp_invalid", "x", { attempts_remaining: 1 })).message).toBe("1 attempt left.");
  });

  it("tells the player how long to wait when OTPs are rate limited", () => {
    const f = friendlyError(new ApiError(429, "otp_rate_limited", "x", { retry_after: 90 }));
    expect(f.message).toBe("Try again in 1:30.");
    expect(f.retryAfter).toBe(90);
  });

  it("explains when check-in opens or that the session is over", () => {
    const soon = new Date(Date.now() + 45 * 60_000).toISOString();
    const later = new Date(Date.now() + 105 * 60_000).toISOString();
    expect(friendlyError(new ApiError(409, "checkin_window_closed", "x", { opens_at: soon, ends_at: later })).message).toMatch(
      /^Check-in opens at /,
    );
    const past = new Date(Date.now() - 10 * 60_000).toISOString();
    expect(friendlyError(new ApiError(409, "checkin_window_closed", "x", { opens_at: past, ends_at: past })).message).toMatch(
      /^This session ended at /,
    );
  });

  it("falls back to the server message for unmapped codes", () => {
    const f = friendlyError(new ApiError(422, "something_new", "The backend explains it"));
    expect(f.title).toBe("Something went wrong");
    expect(f.message).toBe("The backend explains it");
  });

  it("handles non-API errors", () => {
    expect(friendlyError(new TypeError("boom"))).toEqual({ title: "Something went wrong", message: "Please try again.", code: "unknown" });
    expect(errorCode(new TypeError("boom"))).toBeNull();
    expect(errorCode(new ApiError(409, "hold_limit_reached", "x"))).toBe("hold_limit_reached");
  });
});

describe("parseError", () => {
  it("reads the API error envelope", async () => {
    const res = new Response(JSON.stringify({ error: { code: "payment_required", message: "Balance due", details: { due_paise: 30000 } } }), {
      status: 409,
      headers: { "Content-Type": "application/json" },
    });
    const err = await parseError(res);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(409);
    expect(err.code).toBe("payment_required");
    expect(err.details).toEqual({ due_paise: 30000 });
  });

  it("survives non-JSON bodies such as a proxy error page", async () => {
    const err = await parseError(new Response("<html>Bad gateway</html>", { status: 502, statusText: "Bad Gateway" }));
    expect(err.code).toBe("http_502");
    expect(err.status).toBe(502);
  });
});

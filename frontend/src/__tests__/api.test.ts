import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, getSession, refresh, setSession } from "../lib/api";

const principal = { id: "u1", kind: "staff", name: "Desk", roles: ["reception"], permissions: ["bookings.view"] };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  setSession("staff", null);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function authHeader(call: number): string | undefined {
  const init = fetchMock.mock.calls[call]?.[1];
  return (init?.headers as Record<string, string> | undefined)?.Authorization;
}

describe("api client auth", () => {
  it("refreshes once on token_expired and replays the request with the new token", async () => {
    setSession("staff", { token: "old", principal: principal as never });
    fetchMock
      .mockResolvedValueOnce(json(401, { error: { code: "token_expired", message: "expired" } }))
      .mockResolvedValueOnce(json(200, { access_token: "new", principal }))
      .mockResolvedValueOnce(json(200, { ok: true }));

    await expect(api("/admin/live", { audience: "staff" })).resolves.toEqual({ ok: true });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(authHeader(0)).toBe("Bearer old");
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe("/api/v1/auth/refresh?audience=staff");
    expect((fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>)["X-Requested-With"]).toBe("courtos");
    expect(authHeader(2)).toBe("Bearer new");
    expect(getSession("staff")?.token).toBe("new");
  });

  it("surfaces the original error when the refresh fails", async () => {
    setSession("staff", { token: "old", principal: principal as never });
    fetchMock
      .mockResolvedValueOnce(json(401, { error: { code: "token_expired", message: "expired" } }))
      .mockResolvedValueOnce(json(401, { error: { code: "session_invalid", message: "ended" } }));

    const err = await api("/admin/live", { audience: "staff" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe("token_expired");
    expect(getSession("staff")).toBeNull();
  });

  it("shares one refresh between concurrent callers", async () => {
    fetchMock.mockResolvedValue(json(200, { access_token: "t", principal }));
    const [a, b] = await Promise.all([refresh("staff"), refresh("staff")]);
    expect(a && b).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("waits and retries once when another tab won the refresh race", async () => {
    fetchMock
      .mockResolvedValueOnce(json(401, { error: { code: "refresh_race", message: "retry" } }))
      .mockResolvedValueOnce(json(200, { access_token: "after-race", principal }));
    await expect(refresh("staff")).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getSession("staff")?.token).toBe("after-race");
  });

  it("turns a dropped connection into a friendly network_error", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const err = await api("/public/facilities/smash-it-up").catch((e: unknown) => e);
    expect((err as ApiError).code).toBe("network_error");
    expect((err as ApiError).status).toBe(0);
  });

  it("sends the idempotency key it is given", async () => {
    fetchMock.mockResolvedValueOnce(json(201, { id: "b1" }));
    await api("/me/bookings", { method: "POST", body: { a: 1 }, idempotencyKey: "intent-123" });
    const headers = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe("intent-123");
    expect(headers["Content-Type"]).toBe("application/json");
  });
});

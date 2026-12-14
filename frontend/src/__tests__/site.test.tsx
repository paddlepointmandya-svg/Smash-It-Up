import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter, type RouteObject } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePin } from "../admin/SettingsPage";
import type { Availability, FacilityPublic } from "../lib/types";
import { routes } from "../router";
import { DIRECTIONS_URL } from "../site/content";
import { en } from "../site/copy.en";
import { buildFacts } from "../site/facts";
import { LangProvider } from "../site/i18n";
import { LangToggle } from "../site/layout/SiteHeader";
import { DirectionsPage, handOver } from "../site/pages/DirectionsPage";
import { HomePage } from "../site/pages/HomePage";
import { cancellationPolicy, termsPolicy } from "../site/policies";
import { Preloader } from "../site/ui/motion";

const court = (n: number) => ({ id: `c${n}`, code: `C${n}`, slug: `court-${n}`, name: `Court ${n}`, sport: "pickleball" });

function facility(online = false): FacilityPublic {
  return {
    slug: "smash-it-up",
    name: "Smash It Up",
    legal_name: null,
    timezone: "Asia/Kolkata",
    currency: "INR",
    phone: "8904534545",
    email: null,
    address: [],
    maps_url: null,
    courts: [court(1), court(2)],
    online_booking_enabled: online,
    policy: {
      allowed_durations: [60, 90, 120],
      slot_granularity_minutes: 30,
      max_advance_days: 14,
      hold_minutes: 10,
      cancellation_cutoff_minutes: 1440,
      refund_percent_before_cutoff: 60,
      refund_percent_after_cutoff: 0,
      late_cancellation_allowed: true,
      customer_can_reschedule: true,
    },
  };
}

function availability(duration: number): Availability {
  const slot = (h: number) => ({
    start_at: `2026-12-14T${String(h).padStart(2, "0")}:00:00+05:30`,
    end_at: `2026-12-14T${String(h + 1).padStart(2, "0")}:00:00+05:30`,
    available: true,
    reason: null,
    price_paise: (40000 * duration) / 60,
    labels: [],
  });
  const c = (n: number) => ({
    court: court(n),
    open_windows: [{ start_at: "2026-12-14T05:00:00+05:30", end_at: "2026-12-14T23:00:00+05:30" }],
    slots: [slot(6), slot(18)],
    occupancy: [],
  });
  return {
    date: "2026-12-14",
    duration_minutes: duration,
    granularity_minutes: 30,
    timezone: "Asia/Kolkata",
    generated_at: "",
    courts: [c(1), c(2)],
  };
}

function mockApi(online = false) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    let body: unknown = {};
    if (url.endsWith("/public/facilities/smash-it-up")) body = facility(online);
    else if (url.includes("/court-status"))
      body = [
        { court: court(1), state: "available", until: null, next_free_at: null },
        { court: court(2), state: "in_use", until: null, next_free_at: "2026-12-14T18:30:00+05:30" },
      ];
    else if (url.includes("/availability"))
      body = availability(Number(new URL(url, "http://x").searchParams.get("duration_minutes")));
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <LangProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </LangProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("live facts", () => {
  it("derives price, hours and durations from the booking system", () => {
    const f = buildFacts(facility(), [availability(60), availability(90), availability(120)], [60, 90, 120]);
    expect(f.hourPaise).toBe(40000);
    expect(f.durationPrices.map((d) => d.paise)).toEqual([40000, 60000, 80000]);
    expect(f.hoursText).toBe("5:00 AM – 11:00 PM");
    expect(f.openHours).toBe(18);
    expect(en.pricing.hourly(f)).toBe("₹400 per hour");
    expect(en.home.courtBody(f)).toContain("1, 1½ or 2 hours");
  });

  it("falls back to the owner's facts, never to an invented price, when the API is down", () => {
    const f = buildFacts(undefined, [], [60]);
    expect(f.hourPaise).toBeNull();
    expect(en.pricing.hourly(f)).toBeNull();
    expect(f.hoursText).toBe("5:00 AM – 11:00 PM");
    expect(f.phone).toBe("8904534545");
  });
});

describe("home page", () => {
  it("promises the real request-and-pay-at-desk flow while online payment is off", async () => {
    mockApi(false);
    wrap(<HomePage />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Your space\.\s*Your energy\.\s*Your experience\./);
    expect(await screen.findByText("We confirm")).toBeInTheDocument();
    expect(screen.queryByText(/Pay online/)).not.toBeInTheDocument();
    expect(await screen.findAllByText("₹400 per hour")).not.toHaveLength(0);
  });

  it("switches the steps to online payment when the venue turns it on", async () => {
    mockApi(true);
    wrap(<HomePage />);
    expect(await screen.findByText("Confirm your number")).toBeInTheDocument();
  });

  it("links each live court straight to its booking page", async () => {
    mockApi(false);
    wrap(<HomePage />);
    const free = await screen.findByRole("link", { name: /Court 1: Free now/ });
    expect(free).toHaveAttribute("href", "/book/court-1");
    const busy = screen.getByRole("link", { name: /Court 2: In play · free at 6:30 PM/ });
    expect(within(busy).getByText(/In play/)).toBeInTheDocument();
  });
});

describe("language", () => {
  it("switches to Kannada, marks the page language and remembers the choice", async () => {
    const user = userEvent.setup();
    wrap(<LangToggle />);
    await user.click(screen.getByRole("button", { name: /view in Kannada/i }));
    expect(await screen.findByRole("button", { name: /^English/ })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("kn-IN");
    expect(localStorage.getItem("siu.lang")).toBe("kn");
  });
});

describe("policies", () => {
  it("state the venue's real cancellation rules", () => {
    const f = buildFacts(facility(), [], [60]);
    const text = JSON.stringify(cancellationPolicy(f));
    expect(text).toContain("at least 24 hours before your start time for a 60% refund");
    expect(text).toContain("no refund");
    expect(JSON.stringify(termsPolicy(f))).toContain("is not a booking until the desk confirms it");
  });
});

describe("printed QR targets", () => {
  it("/directions hands straight over to Google Maps at the owner's pin", () => {
    const go = vi.spyOn(handOver, "go").mockImplementation(() => {});
    render(<DirectionsPage />);
    expect(go).toHaveBeenCalledWith("https://www.google.com/maps/dir/?api=1&destination=12.5141592,76.8805847");
    expect(screen.getByRole("link", { name: /directions to smash it up/i }).getAttribute("href")).toBe(DIRECTIONS_URL);
    go.mockRestore();
  });

  it("keeps every printed path routed", () => {
    const paths = (rs: RouteObject[]): string[] => rs.flatMap((r) => [r.path ?? "", ...paths(r.children ?? [])]);
    expect(paths(routes)).toEqual(expect.arrayContaining(["directions", "q/:code", "book/:courtSlug", "book"]));
  });
});

describe("admin map pin", () => {
  it("accepts coordinates or a Maps link and rejects nonsense", () => {
    expect(parsePin("12.5141592, 76.8805847")).toEqual({ latitude: 12.5141592, longitude: 76.8805847 });
    expect(parsePin("https://www.google.com/maps/@12.5141592,76.8805847,17z")).toEqual({
      latitude: 12.5141592,
      longitude: 76.8805847,
    });
    expect(parsePin("  ")).toEqual({ latitude: null, longitude: null });
    expect(parsePin("Bannur Road")).toBeNull();
    expect(parsePin("95.1, 76.8")).toBeNull();
  });
});

describe("intro", () => {
  const unlocks = () => {
    const seen = { n: 0 };
    const on = () => seen.n++;
    window.addEventListener("siu:scroll-unlock", on);
    return { seen, stop: () => window.removeEventListener("siu:scroll-unlock", on) };
  };

  it("releases the page if the visitor leaves before it finishes", () => {
    const u = unlocks();
    const onDone = vi.fn();
    const view = wrap(<Preloader onDone={onDone} />);
    expect(document.documentElement.dataset.intro).toBe("pending");
    view.unmount();
    expect(document.documentElement.dataset.intro).toBeUndefined();
    expect(u.seen.n).toBe(1);
    expect(onDone).not.toHaveBeenCalled();
    u.stop();
  });

  it("ends on its deadline even if the 3D never reports ready", async () => {
    vi.useFakeTimers();
    const u = unlocks();
    const onDone = vi.fn();
    const view = wrap(<Preloader onDone={onDone} />);
    await vi.advanceTimersByTimeAsync(4200);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(document.documentElement.dataset.intro).toBeUndefined();
    view.unmount(); // already released: no second unlock
    expect(u.seen.n).toBe(1);
    u.stop();
    vi.useRealTimers();
  });
});

import { type APIRequestContext, expect } from "@playwright/test";

export const FACILITY = "smash-it-up";
export const SCREENSHOTS = "e2e/screenshots";

// Development seed accounts (see backend `courtos seed`). Never real credentials.
export const OWNER = { email: "owner@smashitup.in", password: "Owner-Pass-2026!" };
export const DESK = { email: "desk@smashitup.in", password: "Desk-Pass-2026!" };

export interface CourtRow {
  id: string;
  slug: string;
  name: string;
}

export interface QrRow {
  id: string;
  kind: "facility" | "court";
  court_id: string | null;
  code: string;
  is_active: boolean;
}

interface SlotRow {
  start_at: string;
  available: boolean;
}

/** A fresh +91 90000xxxxx number per call so every run starts as a new player (and dodges OTP limits). */
export function uniquePhone(): string {
  const tail = (Date.now() * 7 + Math.floor(Math.random() * 1000)) % 100_000;
  return `90000${String(tail).padStart(5, "0")}`;
}

/** YYYY-MM-DD in Asia/Kolkata, `offset` days from today. */
export function istDate(offset = 0): string {
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(),
  );
  const [y, m, d] = ymd.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + offset)).toISOString().slice(0, 10);
}

/** Staff bearer token from the API directly (an isolated request context, so the browser stays signed out). */
export async function staffToken(request: APIRequestContext, who = OWNER): Promise<string> {
  const res = await request.post("/api/v1/auth/staff/login", { data: who });
  expect(res.ok(), `staff login failed: ${res.status()} ${await res.text()}`).toBeTruthy();
  return ((await res.json()) as { access_token: string }).access_token;
}

export async function adminGet<T>(request: APIRequestContext, token: string, path: string): Promise<T> {
  const res = await request.get(`/api/v1${path}`, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBeTruthy();
  return (await res.json()) as T;
}

export async function courtBySlug(request: APIRequestContext, token: string, slug: string): Promise<CourtRow> {
  const courts = await adminGet<CourtRow[]>(request, token, "/admin/courts");
  const court = courts.find((c) => c.slug === slug);
  expect(court, `court ${slug} missing from seed`).toBeTruthy();
  return court!;
}

/** The first day (from `fromOffset`) on which `courtSlug` has a free slot of `duration` minutes. */
export async function firstOpenDay(
  request: APIRequestContext,
  courtSlug: string,
  { fromOffset = 1, duration = 60, maxDays = 10 } = {},
): Promise<{ offset: number; date: string; slot: SlotRow }> {
  for (let offset = fromOffset; offset < fromOffset + maxDays; offset += 1) {
    const date = istDate(offset);
    const res = await request.get(`/api/v1/public/facilities/${FACILITY}/availability?date=${date}&duration_minutes=${duration}`);
    expect(res.ok()).toBeTruthy();
    const body = (await res.json()) as { courts: { court: { slug: string }; slots: SlotRow[] }[] };
    const slot = body.courts.find((c) => c.court.slug === courtSlug)?.slots.find((s) => s.available);
    if (slot) return { offset, date, slot };
  }
  throw new Error(`No free ${duration}-minute slot on ${courtSlug} in the next ${maxDays} days`);
}

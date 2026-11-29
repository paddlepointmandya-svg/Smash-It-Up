import { type APIRequestContext, expect, test } from "@playwright/test";
import { FACILITY, SCREENSHOTS, firstOpenDay, istDate, uniquePhone } from "./helpers";

// Smash It Up rule (owner, 2026-11-29): cancel ≥ 24 h before the start → 60 % refund; later → no refund,
// but the player can still cancel so the court can be sold again.

interface Slot {
  start_at: string;
  available: boolean;
}

async function signIn(request: APIRequestContext): Promise<string> {
  const phone = `+91${uniquePhone()}`;
  const challenge = await (await request.post("/api/v1/auth/otp/request", { data: { phone } })).json();
  const verified = await request.post("/api/v1/auth/otp/verify", {
    data: { challenge_id: challenge.challenge_id, code: challenge.dev_code, full_name: "E2E Canceller" },
  });
  expect(verified.ok(), await verified.text()).toBeTruthy();
  return ((await verified.json()) as { access_token: string }).access_token;
}

async function courtId(request: APIRequestContext, slug: string): Promise<string> {
  const facility = await (await request.get(`/api/v1/public/facilities/${FACILITY}`)).json();
  return (facility.courts as { id: string; slug: string }[]).find((c) => c.slug === slug)!.id;
}

/** Book and pay (mock gateway); returns the booking reference. */
async function paidBooking(request: APIRequestContext, token: string, court: string, startAt: string): Promise<string> {
  const res = await request.post("/api/v1/me/bookings", {
    headers: { Authorization: `Bearer ${token}` },
    data: { court_id: court, start_at: startAt, duration_minutes: 60 },
  });
  expect(res.status(), await res.text()).toBe(201);
  const body = await res.json();
  const paid = await request.post(`/api/v1/dev/mock-gateway/orders/${body.payment.checkout.order_id}/simulate`, {
    data: { outcome: "success" },
  });
  expect(paid.ok()).toBeTruthy();
  return body.booking.reference as string;
}

/** A free slot on `slug` starting within the next 23 hours (no-refund territory), if there is one. */
async function slotWithin23Hours(request: APIRequestContext, slug: string): Promise<string | null> {
  const limit = Date.now() + 23 * 3600_000;
  for (const date of [istDate(0), istDate(1)]) {
    const res = await request.get(`/api/v1/public/facilities/${FACILITY}/availability?date=${date}&duration_minutes=60`);
    const body = (await res.json()) as { courts: { court: { slug: string }; slots: Slot[] }[] };
    const slot = body.courts
      .find((c) => c.court.slug === slug)
      ?.slots.find((s) => s.available && new Date(s.start_at).getTime() < limit);
    if (slot) return slot.start_at;
  }
  return null;
}

test("cancellation shows the exact refund: 60 % a day ahead, nothing inside 24 hours", async ({ page }) => {
  // page.request shares the browser's cookies, so signing in here also signs the SPA in (refresh cookie).
  const token = await signIn(page.request);
  const court2 = await courtId(page.request, "court-2");
  const early = await firstOpenDay(page.request, "court-2", { fromOffset: 2 });
  const lateStart = await slotWithin23Hours(page.request, "court-2");
  test.skip(lateStart === null, "no free slot in the next 23 hours on Court 2");
  const earlyRef = await paidBooking(page.request, token, court2, early.slot.start_at);
  const lateRef = await paidBooking(page.request, token, court2, lateStart!);

  await page.goto("/my-bookings");
  const card = (ref: string) => page.getByRole("listitem").filter({ hasText: ref });
  await expect(card(earlyRef)).toBeVisible();
  await expect(card(lateRef)).toBeVisible();

  // ≥ 24 h ahead: 60 % back, amount shown before confirming
  await card(earlyRef).getByRole("button", { name: "Cancel" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(/You'll get a 60% refund \(₹[\d,]+\)/);
  await page.screenshot({ animations: "disabled", path: `${SCREENSHOTS}/cancel-refund-mobile.png` });
  await dialog.getByRole("button", { name: "Keep booking" }).click();
  await expect(dialog).toBeHidden();

  // Inside 24 h: clearly no refund, but the player can still free the court
  await card(lateRef).getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toContainText("No refund");
  await expect(dialog).toContainText("doesn't refund anything");
  await page.screenshot({ animations: "disabled", path: `${SCREENSHOTS}/cancel-no-refund-mobile.png` });
  await dialog.getByRole("button", { name: "Cancel booking" }).click();
  await expect(page.getByText("Booking cancelled")).toBeVisible();
});

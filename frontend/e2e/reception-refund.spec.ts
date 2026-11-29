import { expect, test } from "@playwright/test";
import { OWNER, SCREENSHOTS, courtBySlug, firstOpenDay, staffToken, uniquePhone } from "./helpers";

test("manager cancels a cash booking with a full refund, then hands the cash back and marks it refunded", async ({ page, request }) => {
  // Arrange via the API: a cash-paid reception booking on Court 2, a couple of days out (check-in can't be open).
  const token = await staffToken(request);
  const court2 = await courtBySlug(request, token, "court-2");
  const open = await firstOpenDay(request, "court-2", { fromOffset: 2 });
  const created = await request.post("/api/v1/admin/bookings", {
    headers: { Authorization: `Bearer ${token}`, "Idempotency-Key": crypto.randomUUID() },
    data: {
      court_id: court2.id,
      start_at: open.slot.start_at,
      duration_minutes: 60,
      source: "reception",
      phone: uniquePhone(),
      name: "E2E Refund",
      payment: { method: "cash" },
    },
  });
  expect(created.ok(), `create booking: ${created.status()} ${await created.text()}`).toBeTruthy();
  const booking = (await created.json()) as { reference: string; paid_paise: number };
  expect(booking.paid_paise).toBeGreaterThan(0);

  // Sign in as the owner (refunds need payments.refund) and open the booking drawer.
  await page.goto(`/admin/login?next=${encodeURIComponent(`/admin/bookings?q=${booking.reference}`)}`);
  await page.getByLabel("Work email").fill(OWNER.email);
  await page.getByLabel("Password").fill(OWNER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Bookings" })).toBeVisible();
  await page.getByRole("button", { name: "Open" }).first().click();
  const drawer = page.getByRole("dialog", { name: `Booking ${booking.reference}` });
  await expect(drawer).toBeVisible();

  // Cancel with a full refund.
  await drawer.getByRole("button", { name: "Cancel", exact: true }).click();
  const cancel = page.getByRole("dialog", { name: `Cancel ${booking.reference}?` });
  await cancel.getByLabel("Reason").fill("Player called to cancel (e2e)");
  await cancel.getByLabel("Refund").selectOption("full");
  await cancel.getByRole("button", { name: "Cancel booking" }).click();
  await expect(cancel).toBeHidden();
  await expect(page.getByText(`Cancelled ${booking.reference}`)).toBeVisible();

  // The drawer refreshes with a Refunds section. Counter (cash) refunds stay pending until the money is handed back.
  const refunds = drawer.getByRole("list", { name: "Refunds" });
  await expect(refunds.getByRole("listitem")).toHaveCount(1);
  await expect(refunds.getByText("Refund pending", { exact: true })).toBeVisible();
  await expect(drawer.getByText(/awaiting cashier settlement/)).toBeVisible();
  await expect(page.getByText(/refund awaiting cashier settlement/).first()).toBeVisible(); // toast, never "issued"
  await expect(page.getByText(/issued/)).toHaveCount(0);
  await page.screenshot({ animations: "disabled", path: `${SCREENSHOTS}/booking-refund-pending-desktop.png` });

  // Pending refunds panel → hand the cash back → mark it refunded.
  await drawer.getByRole("button", { name: "Close" }).click();
  const row = page.getByRole("list", { name: "Pending refunds" }).getByRole("listitem").filter({ hasText: booking.reference });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Mark refunded" }).click();
  const settle = page.getByRole("dialog", { name: /^Mark ₹[\d,.]+ refunded$/ });
  await expect(settle.getByLabel("Refunded by")).toHaveValue("cash");
  await settle.getByRole("button", { name: "Money handed back" }).click();
  await expect(settle).toBeHidden();
  await expect(row).toHaveCount(0);

  await page.getByRole("button", { name: "Open" }).first().click();
  await expect(drawer.getByRole("list", { name: "Refunds" }).getByText("Refunded", { exact: true })).toBeVisible();
  await expect(drawer.getByText(/awaiting cashier settlement/)).toHaveCount(0);
  await page.screenshot({ animations: "disabled", path: `${SCREENSHOTS}/booking-refund-desktop.png` });
});

import { expect, test } from "@playwright/test";
import { SCREENSHOTS, type QrRow, adminGet, courtBySlug, firstOpenDay, staffToken, uniquePhone } from "./helpers";

test("player scans the Court 1 QR, books a slot, pays in test mode and gets a check-in QR", async ({ page, request }) => {
  // Arrange: the printed QR code for Court 1, read with an owner token in an isolated request context.
  const token = await staffToken(request);
  const court1 = await courtBySlug(request, token, "court-1");
  const codes = await adminGet<QrRow[]>(request, token, "/admin/qr-codes");
  const qr = codes.find((c) => c.kind === "court" && c.court_id === court1.id && c.is_active);
  expect(qr, "active QR code for Court 1").toBeTruthy();
  const open = await firstOpenDay(request, "court-1", { fromOffset: 1 });

  // Home
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: /court 1/i }).first()).toBeVisible();
  await page.screenshot({ animations: "disabled", path: `${SCREENSHOTS}/home-mobile.png`, fullPage: true });

  // Scan → lands on Court 1's schedule with the QR remembered
  await page.goto(`/q/${qr!.code}`);
  await expect(page).toHaveURL(/\/book\/court-1\?qr=/);
  await expect(page.getByText(/you scanned the code on badminton court 1/i)).toBeVisible();

  // Pick the first open day (from the API) and its first free slot
  const times = page.getByRole("region", { name: "Available times" });
  const loaded = page.waitForResponse((r) => r.url().includes(`/availability?date=${open.date}`) && r.ok());
  await page.getByRole("group", { name: "Day" }).getByRole("button").nth(open.offset).click();
  await loaded;
  await expect(times).toHaveAttribute("aria-busy", "false");
  const slot = times.getByRole("button", { disabled: false }).first();
  await slot.click();
  await expect(slot).toHaveAttribute("aria-pressed", "true");
  const continueButton = page.getByRole("button", { name: "Continue" });
  await expect(continueButton).toBeVisible();
  await page.screenshot({ animations: "disabled", path: `${SCREENSHOTS}/slots-mobile.png` });
  await continueButton.click();

  // Checkout → OTP with the development echo code
  await expect(page).toHaveURL(/\/checkout$/);
  await page.getByLabel("Your name").fill("E2E Player");
  await page.getByLabel("Mobile number").fill(uniquePhone());
  await page.getByRole("button", { name: "Send code" }).click();
  const devCode = page.getByRole("button", { name: /^\d{6}$/ });
  await expect(devCode).toBeVisible();
  const code = (await devCode.textContent())!.trim();
  await page.getByRole("textbox", { name: "Digit 1 of 6" }).fill(code); // one-time-code autofill path

  // Hold and pay (mock gateway, no money moves)
  const pay = page.getByRole("button", { name: /^Hold slot and pay ₹/ });
  await expect(pay).toBeVisible();
  await pay.click();
  await expect(page).toHaveURL(/\/pay\/mock\/[^?]+\?booking=/);
  await expect(page.getByText("Test payment")).toBeVisible();
  await page.getByRole("button", { name: /simulate success/i }).click();

  // Confirmation: reference + scannable QR
  await expect(page).toHaveURL(/\/booking\/SIU-[0-9A-Z]+\?k=/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "You're booked" })).toBeVisible();
  await expect(page.getByTestId("booking-reference")).toHaveText(/^SIU-[0-9A-Z]{4,}$/);
  const qrImage = page.getByRole("img", { name: /check-in qr for booking SIU-/i });
  await expect(qrImage).toBeVisible();
  await expect.poll(() => qrImage.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await page.screenshot({ animations: "disabled", path: `${SCREENSHOTS}/confirmation-mobile.png`, fullPage: true });
});

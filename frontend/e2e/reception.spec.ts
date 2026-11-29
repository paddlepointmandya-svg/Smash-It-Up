import { expect, test } from "@playwright/test";
import { DESK, SCREENSHOTS, uniquePhone } from "./helpers";

test("reception books a cash walk-in on Court 2 and checks the player in", async ({ page }) => {
  // Sign in at the desk
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/login\?next=/);
  await page.getByLabel("Work email").fill(DESK.email);
  await page.getByLabel("Password").fill(DESK.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  // Live courts board
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("heading", { name: "Live courts" })).toBeVisible();
  await expect(page.getByText("Badminton Court 1").first()).toBeVisible();
  await expect(page.getByText("Badminton Court 2").first()).toBeVisible();
  await page.screenshot({ animations: "disabled", path: `${SCREENSHOTS}/live-desktop.png` });

  // Walk-in: Court 2, the current or next free slot (tomorrow if today is done), cash
  await page.getByRole("link", { name: "New walk-in" }).click();
  await expect(page.getByRole("heading", { name: "Walk-in booking" })).toBeVisible();
  await page.getByRole("group", { name: "Court" }).getByRole("button", { name: "Badminton Court 2" }).click();
  const book = page.getByRole("button", { name: /^Book Court 2 · / });
  const startTimes = page.getByRole("group", { name: "Start time" });
  await expect(startTimes.getByRole("button").first()).toBeVisible();
  if (!(await book.isVisible())) {
    await page.getByRole("button", { name: "Tomorrow" }).click();
  }
  await page.getByLabel("Mobile (optional)").fill(uniquePhone());
  await page.getByLabel("Name").fill("E2E Walk-in");
  await page.getByRole("group", { name: "Payment method" }).getByRole("button", { name: "Cash" }).click();
  await expect(book).toBeEnabled();
  await expect(book).toHaveAccessibleName(/cash$/);
  await book.click();

  const reference = page.getByTestId("walkin-reference");
  await expect(reference).toHaveText(/^SIU-[0-9A-Z]{4,}$/);
  const ref = (await reference.textContent())!.trim();
  await expect(page.getByText(/paid by CASH/)).toBeVisible();

  // Check in by typing the reference at /admin/check-in
  await page.getByRole("link", { name: "Check-in" }).click();
  await expect(page.getByRole("heading", { name: "Check-in" })).toBeVisible();
  await page.getByLabel("Booking reference").fill(ref);
  await page.getByRole("button", { name: "Check in", exact: true }).click();

  // Either it is inside the check-in window, or the desk sees the friendly explanation.
  const checkedIn = page.getByText("Checked in", { exact: true });
  const notOpen = page.getByText("Check-in isn't open");
  await expect(checkedIn.or(notOpen)).toBeVisible();
  if (await checkedIn.isVisible()) {
    await expect(page.getByText(ref).last()).toBeVisible();
  } else {
    await expect(page.getByText(/Check-in opens at|This session ended at/)).toBeVisible();
  }
});

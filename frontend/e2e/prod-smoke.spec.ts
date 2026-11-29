import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { OWNER } from "./helpers";

// Production smoke test for the web container (nginx + built bundle). Against the Vite dev server it
// skips itself, because only nginx sends the CSP. Run it with:
//   E2E_BASE_URL=http://localhost:8080 npx playwright test --project=prod
// The expected policy is read from nginx.conf, so the file and the test cannot drift apart.
const NGINX_CSP = /default\s+"(default-src[^"]+)"/.exec(readFileSync(new URL("../nginx.conf", import.meta.url), "utf8"))?.[1];

declare global {
  interface Window {
    __cspViolations: string[];
  }
}

test.beforeEach(async ({ request }) => {
  const res = await request.get("/");
  test.skip(!res.headers()["content-security-policy"], "No CSP header: not the nginx-served build (dev server?)");
});

test("headers: CSP from nginx.conf, SPA fallback, caching and missing chunks", async ({ request }) => {
  expect(NGINX_CSP, "CSP map default in nginx.conf").toBeTruthy();
  const home = await request.get("/");
  expect(home.headers()["content-security-policy"]).toBe(NGINX_CSP);
  expect(home.headers()["cache-control"]).toBe("no-cache");
  expect(home.headers()["x-frame-options"]).toBe("DENY");
  expect(home.headers()["x-content-type-options"]).toBe("nosniff");

  const deepLink = await request.get("/booking/SIU-0000?k=not-a-key");
  expect(deepLink.status()).toBe(200);
  expect(deepLink.headers()["content-type"]).toContain("text/html");

  const script = /src="(\/assets\/index-[^"]+\.js)"/.exec(await home.text())?.[1];
  expect(script, "entry chunk in index.html").toBeTruthy();
  const asset = await request.get(script!);
  expect(asset.headers()["cache-control"]).toBe("public, max-age=31536000, immutable");

  const missing = await request.get("/assets/does-not-exist.js");
  expect(missing.status()).toBe(404);
  expect(missing.headers()["cache-control"]).toBeUndefined();

  const api = await request.get("/api/v1/public/facilities/smash-it-up");
  expect(api.ok()).toBeTruthy();
  expect(api.headers()["content-security-policy"]).toBeUndefined();
});

test("the built app runs under the CSP without violations", async ({ page }) => {
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      window.__cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  const consoleErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && /Content Security Policy|Refused to/i.test(m.text())) consoleErrors.push(m.text());
  });
  const violations = async () => page.evaluate(() => window.__cspViolations);

  for (const path of ["/", "/book", "/contact"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    expect(await violations(), path).toEqual([]);
  }

  // Staff pages, including the QR page whose previews are blob: images.
  await page.goto("/admin/login");
  await page.getByLabel("Work email").fill(OWNER.email);
  await page.getByLabel("Password").fill(OWNER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Live courts" })).toBeVisible();
  await page.getByRole("link", { name: /^QR codes$/ }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect
    .poll(() => page.locator("img[src^='blob:']").evaluateAll((imgs) => imgs.filter((i) => (i as HTMLImageElement).naturalWidth > 0).length))
    .toBeGreaterThan(0);
  expect(await violations(), "/admin/qr").toEqual([]);
  expect(consoleErrors).toEqual([]);
});

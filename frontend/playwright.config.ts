import { defineConfig } from "@playwright/test";

// Uses the system Chrome; this project never downloads Playwright browsers.
const CHROME = process.env.PLAYWRIGHT_CHROME ?? "/usr/bin/google-chrome";
const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:5173";

export default defineConfig({
  testDir: "./e2e",
  // The suites book real slots in the dev database; run them one at a time.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    launchOptions: { executablePath: CHROME },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "en-IN",
  },
  projects: [
    {
      name: "mobile",
      testMatch: /customer-.*\.spec\.ts/,
      use: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    },
    {
      name: "desktop",
      testMatch: /reception.*\.spec\.ts/,
      use: { viewport: { width: 1440, height: 900 } },
    },
    {
      // nginx + built bundle (headers, CSP); skips itself against the dev server.
      name: "prod",
      testMatch: /prod-.*\.spec\.ts/,
      use: { viewport: { width: 1280, height: 800 } },
    },
  ],
  // Vite proxies /api to the CourtOS API on :8000, which must already be running.
  webServer: {
    command: "npm run dev",
    url: BASE_URL,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});

/**
 * Real-backend E2E config — zero-mock verification suite.
 *
 * Unlike the FE-32 smoke config (mock backend), NOTHING here intercepts
 * traffic: every spec talks to the live stack documented in
 * `.docs/testing/e2e-real-scenarios.md`. The `webServer` block is absent —
 * the portal dev server (:5174) and both BE instances must already run.
 *
 * Run: `npx playwright test --config e2e/real/playwright.real.config.ts`
 */
import { defineConfig } from "@playwright/test";

const isCI = !!process.env.CI;

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.ts",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1, // shared real DB — serial by design
  retries: isCI ? 1 : 0,
  reporter: [
    ["list"],
    ["html", { outputFolder: "../../../.test-reports/e2e-real-html", open: "never" }],
  ],
  outputDir: "../../../.test-reports/e2e-real-artifacts",
  use: {
    channel: "chromium",
    headless: true,
    actionTimeout: 10_000,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "api", testMatch: /api\.spec\.ts/ },
    { name: "portal", testMatch: /portal.*\.spec\.ts/ },
    { name: "extension", testMatch: /extension.*\.spec\.ts/ },
  ],
});

/**
 * FE-32 — Playwright E2E smoke suite config (TASK-FE-507).
 *
 * Two projects:
 *  - `web`:       the built Web Portal SPA (`dist-web/`, served by `vite preview`).
 *  - `extension`: the REAL packed extension (`dist-extension/`) loaded via
 *                 `chromium.launchPersistentContext` + `--load-extension`
 *                 (same discipline as scripts/smoke-extension.mjs: the
 *                 bundled "chromium" channel keeps --load-extension working —
 *                 branded Chrome ≥137 ignores it — and its new headless mode
 *                 supports extensions).
 *
 * Backend mode (`technical/environment-variables.md`):
 *  - `E2E_BACKEND_URL` unset or "mock" → every `/api/v1/**` request is served
 *    by the route-interception fixtures in `e2e/fixtures/mock-backend.ts`.
 *  - `E2E_BACKEND_URL=<https://…>` → staging mode: no interception, the specs
 *    run against the real backend (release verification).
 *
 * CI stability: strict mode is always on, `retries: 1` on CI, and SSE
 * assertions poll on rendered text — no fixed sleeps anywhere in the suite.
 */
import { defineConfig } from "@playwright/test";

const isCI = !!process.env.CI;
const staging =
  !!process.env.E2E_BACKEND_URL && process.env.E2E_BACKEND_URL !== "mock";
const WEB_PORT = 4173;

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: false,
  workers: isCI ? 1 : 2,
  retries: isCI ? 1 : 0,
  reporter: [
    ["list"],
    ["html", { outputFolder: "../.test-reports/e2e-html", open: "never" }],
  ],
  outputDir: "../.test-reports/e2e-artifacts",
  use: {
    channel: "chromium",
    headless: true,
    actionTimeout: 7_000,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "web",
      testMatch: /web-portal\.spec\.ts/,
      use: { baseURL: process.env.E2E_BASE_URL ?? `http://127.0.0.1:${WEB_PORT}` },
    },
    {
      name: "extension",
      testIgnore: /web-portal\.spec\.ts/,
    },
  ],
  webServer: staging
    ? undefined
    : {
        command: `npm run preview:web -- --port ${WEB_PORT} --strictPort`,
        url: `http://127.0.0.1:${WEB_PORT}`,
        reuseExistingServer: !isCI,
        timeout: 60_000,
      },
});

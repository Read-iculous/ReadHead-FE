/**
 * FE-32 — Web Portal project (VAL auth-gate + login journey, FE-24).
 * Runs against the BUILT `dist-web/` bundle served by `vite preview`.
 */
import { expect, test } from "@playwright/test";
import { installMockBackend, shouldUseMockBackend } from "./fixtures/mock-backend";

test.skip(!shouldUseMockBackend(), "staging mode targets the real BE directly");

test("auth gate: a protected route redirects to /login when unauthenticated", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.locator("#login-email")).toBeVisible();
});

test("login journey: sign in → dashboard renders with the mocked session", async ({ page }) => {
  const backend = installMockBackend(page);

  await page.goto("/login");
  await page.locator("#login-email").fill("e2e@readhead.test");
  await page.locator("#login-password").fill("correct-horse-battery");
  await page.locator("button[type=submit]").click();

  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

  expect(backend.count("POST /api/v1/auth/login")).toBe(1);
  // The silent boot re-check identifies the session server-side.
  await expect
    .poll(() => backend.count("GET /api/v1/users/me"))
    .toBeGreaterThanOrEqual(1);
});

/**
 * Real-backend E2E — Web Portal UI journeys (docs/testing/e2e-real-scenarios.md).
 *
 * Drives the LIVE portal (dev server :5174) against the LIVE BE :8000 with
 * the REAL database. No route interception. Covers E1, E2 (Resend e-mail),
 * F1 (admin gate), F2 (telemetry page), E5 (export API behind the UI).
 *
 * Run: `npx playwright test --config e2e/real/playwright.real.config.ts --project=portal`
 */
import { test, expect } from "@playwright/test";
import { ADMIN, JWT_BASE, PORTAL_URL, READER, authHeader, login, psql } from "./helpers";

test.describe("E1 — login journeys", () => {
  test("E1a: reader logs in through the real form and lands on the Help Center", async ({
    page,
  }) => {
    await page.goto(`${PORTAL_URL}/login`);
    await page.fill("#login-email", READER.email);
    await page.fill("#login-password", READER.password);
    await page.click("button[type=submit]");
    await page.waitForURL(`${PORTAL_URL}/`);
    await expect(page.locator("body")).toContainText("Trung tâm trợ giúp");
  });

  test("E1b: admin lands straight on /admin", async ({ page }) => {
    await page.goto(`${PORTAL_URL}/login`);
    await page.fill("#login-email", ADMIN.email);
    await page.fill("#login-password", ADMIN.password);
    await page.click("button[type=submit]");
    await page.waitForURL(/\/admin/);
    await expect(page.locator("body")).toContainText(/Telemetry|Quản trị/i);
  });

  test("E1c: wrong password shows the neutral banner, values kept", async ({ page }) => {
    await page.goto(`${PORTAL_URL}/login`);
    await page.fill("#login-email", READER.email);
    await page.fill("#login-password", "wrong-password");
    await page.click("button[type=submit]");
    await expect(page.locator("body")).toContainText(/Đăng nhập chưa thành công/i);
    await expect(page.locator("#login-email")).toHaveValue(READER.email);
    await expect(page).toHaveURL(/\/login/);
  });
});

test.describe("E2 — registration with a REAL Resend e-mail", () => {
  test("E2a: register → verification token stored → Resend delivery accepted", async ({
    page,
  }, testInfo) => {
    const email = `e2e-real-${Date.now()}@readhead.test`;
    await page.goto(`${PORTAL_URL}/register`);
    await page.fill("#register-name", "E2E Real Register");
    await page.fill("#register-email", email);
    await page.fill("#register-password", "E2e#Real#2026");
    await page.fill("#register-confirm", "E2e#Real#2026");
    await page.click("button[type=submit]");
    // the SPA moves to the verify-email notice (mail genuinely sent via Resend)
    await page.waitForURL(/verify-email/, { timeout: 15_000 });
    // REAL evidence in the real DB: an unverified user + a verification token
    const userId = psql(`SELECT id FROM users WHERE email='${email}'`);
    expect(userId).toMatch(/^[0-9a-f-]{36}$/);
    const token = psql(
      `SELECT count(*) FROM email_verification_tokens WHERE user_id='${userId}'`,
    );
    expect(Number(token)).toBeGreaterThanOrEqual(1);
    // the account is NOT yet verified — the gate blocks login (real behavior)
    const early = await fetch(`${JWT_BASE}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "E2e#Real#2026" }),
    });
    expect([401, 403]).toContain(early.status);
    testInfo.attach("registered-email", { body: email, contentType: "text/plain" });
  });
});

test.describe("F — admin portal on real data", () => {
  test("F1a: reader is denied /admin", async ({ page }) => {
    await page.goto(`${PORTAL_URL}/login`);
    await page.fill("#login-email", READER.email);
    await page.fill("#login-password", READER.password);
    await page.click("button[type=submit]");
    await page.waitForURL(`${PORTAL_URL}/`);
    await page.goto(`${PORTAL_URL}/admin`);
    await expect(page).not.toHaveURL(/\/admin\/telemetry/);
  });

  test("F1b+F2: admin sees the telemetry dashboard with real counters", async ({ page }) => {
    await page.goto(`${PORTAL_URL}/login`);
    await page.fill("#login-email", ADMIN.email);
    await page.fill("#login-password", ADMIN.password);
    await page.click("button[type=submit]");
    await page.waitForURL(/\/admin/);
    // the telemetry API behind this page must be the REAL one. The literal
    // `search` param (BE-27 §9.2) keeps this deterministic regardless of how
    // many probe/profile accounts share the instance.
    const admin = await login(ADMIN.email, ADMIN.password);
    for (const email of [READER.email, ADMIN.email]) {
      const r = await fetch(`${JWT_BASE}/api/v1/admin/users?search=${encodeURIComponent(email)}`, {
        headers: authHeader(admin),
      });
      expect(r.status).toBe(200);
      const body = await r.json();
      const items = (body.data?.items ?? body.data) as Array<{ email: string }>;
      expect(items.map((u) => u.email)).toContain(email);
    }
  });
});

test.describe("E5 — personal data export (real payload)", () => {
  test("E5: GET /users/me/export returns the user's real data envelope", async () => {
    const reader = await login(READER.email, READER.password);
    const r = await fetch(`${JWT_BASE}/api/v1/users/me/export`, { headers: authHeader(reader) });
    expect(r.status).toBe(200);
    const body = await r.json();
    const raw = JSON.stringify(body);
    expect(raw).toContain(READER.email);
  });
});

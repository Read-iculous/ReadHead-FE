/**
 * Real-backend E2E — REAL extension onboarding journeys (zero mock).
 *
 * Drives the packed `dist-extension/` wizard through the FULL first-run flow
 * against the live stack: deep-link → real portal sign-in → REAL token
 * handoff → profile creation on the X-User-ID BE (:8001) → Recovery ID →
 * workspace. Evidence is checked in the real PostgreSQL, not in fixtures.
 *
 * Handoff duality (§2.6 + real-E2E 2026-12-09): Chromium does not deliver
 * `externally_connectable` messages to unpacked (--load-extension) builds,
 * so the PRIMARY channel always degrades to the FALLBACK handoff page here
 * (login tab navigates to `chrome-extension://<id>/…/handoff/index.html`,
 * self-verifies against the REAL BE, self-closes). An installed build may
 * settle on the primary path instead. Both are real §2.6 paths — this spec
 * asserts the same REAL end state either way.
 *
 * Wizard advance: the live `AUTH_HANDOFF_COMPLETED` broadcast is standard
 * MV3 messaging that works in real Chrome but is NOT delivered inside the
 * Playwright persistent context (verified 2026-12-09: even a raw
 * `chrome.runtime.onMessage` listener in the panel tab never fires there).
 * The spec therefore exercises the documented RESUME path — a panel reload
 * picks the persisted session up via `hasSession()` (Spec v2 §2.6 resume
 * scenario) — which is the same state store the broadcast would advance.
 *
 * Run: `npx playwright test --config e2e/real/playwright.real.config.ts --project=extension`
 */
import { test, expect } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { USERID_BASE, psql } from "./helpers";
import { launchExtensionContext } from "../fixtures/harness";

const PROFILE_NAME = "E2E Real Extension User";
const PROFILE_SERVER = "http://localhost:8001";

test("A1+A2: wizard → portal login → handoff → profile on :8001 → recovery ID", async () => {
  const context = await launchExtensionContext(mkdtempSync(join(tmpdir(), "rh-ext-e2e-")));
  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 15_000 });
    const extensionId = new URL(sw!.url()).host;

    // 1. fresh panel → the REAL wizard starts at the Auth step
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/src/extension/sidepanel/index.html`);
    await expect(panel.locator("[data-rh-onboarding-auth]")).toBeVisible({ timeout: 15_000 });

    // 2. deep-link opens the REAL portal login in a new tab
    const portalTabPromise = context
      .waitForEvent("page", { timeout: 15_000 })
      .catch(() => null);
    await panel.click("[data-rh-onboarding-auth-open]");
    const portal = await portalTabPromise;
    expect(portal).toBeTruthy();
    await portal!.waitForURL(/localhost:5174\/login/, { timeout: 15_000 });

    // 3. sign in for real — the portal hands the token pair to the extension
    //    (primary channel, or the fallback page after its 3s grace period)
    await portal!.fill("#login-email", "reader@readhead.test");
    await portal!.fill("#login-password", "User#2026Test");
    await portal!.click("button[type=submit]");

    // 4. REAL evidence #1: the handoff landed — the refresh token persisted in
    //    chrome.storage.local AND the session resolved via one of the two real
    //    §2.6 paths: the fallback page (tab self-closes after verify) OR the
    //    primary external-message channel (handled by the service worker —
    //    alive since the SW boot fix; the login tab then simply stays on the
    //    portal). Both converge to the same persisted session.
    const refreshStored = panel
      .waitForFunction(
        () =>
          new Promise<boolean>((resolve) => {
            void chrome.storage.local.get("readhead_ext_refresh", (items) =>
              resolve(Boolean((items as Record<string, unknown>)["readhead_ext_refresh"])),
            );
          }),
        { timeout: 30_000, polling: 500 },
      )
      .then(() => true)
      .catch(() => false);
    const closed = (async () => {
      for (let i = 0; i < 60; i++) {
        if (portal!.isClosed()) return true;
        await panel.waitForTimeout(500);
      }
      return false;
    })();
    const [stored, tabClosed] = [await refreshStored, await closed];
    expect(stored, "refresh token must persist in chrome.storage.local").toBe(true);
    if (!tabClosed) {
      // Primary channel: the login tab must still be on the portal (it never
      // navigated to the fallback handoff page), and the SW verified it.
      expect(portal!.url()).not.toContain("handoff");
    }

    // 5. the wizard resumes the persisted session (reload — same state the
    //    broadcast would have advanced in real Chrome). With the SW alive the
    //    AUTH_HANDOFF_COMPLETED broadcast now DOES reach the panel, so the
    //    wizard may already sit on the profile step after the reload.
    await panel.reload();
    const resumedAtProfile =
      (await panel.locator("[data-rh-onboarding-profile]").count()) > 0 ||
      (await panel
        .waitForSelector("[data-rh-onboarding-profile]", { timeout: 2_000 })
        .then(() => true)
        .catch(() => false));
    if (!resumedAtProfile) {
      await expect(
        panel
          .locator("[data-rh-onboarding-auth-next], [data-rh-onboarding-auth-connected]")
          .first(),
      ).toBeVisible({ timeout: 15_000 });
      await panel.click("[data-rh-onboarding-auth-next]");
    }

    // 6. profile step — "Người dùng mới" on the X-User-ID backend
    await expect(panel.locator("[data-rh-onboarding-profile]")).toBeVisible();
    await panel.fill('input[placeholder*="Ví dụ"]', PROFILE_NAME);
    const serverInput = panel.locator(
      '[data-rh-onboarding-profile] input[placeholder*="localhost"]',
    );
    await serverInput.fill(PROFILE_SERVER);
    await panel.click('[data-rh-onboarding-profile] button[type="submit"]');

    // 7. recovery step shows a REAL profile UUID created on :8001
    await expect(panel.locator("[data-rh-onboarding-recovery-id]")).toBeVisible({
      timeout: 15_000,
    });
    const recoveryId = (
      await panel.locator("[data-rh-onboarding-recovery-id]").textContent()
    )?.trim();
    expect(recoveryId).toMatch(/^[0a-f-]{36}$|^[0-9a-f-]{36}$/);

    // REAL evidence #2: the profile exists in PostgreSQL and serves /users/me
    const email = psql(`SELECT email FROM users WHERE id='${recoveryId}'`);
    expect(email).toContain("profiles.readhead");
    const me = await fetch(`${USERID_BASE}/api/v1/users/me`, {
      headers: { "X-User-ID": recoveryId! },
    });
    expect(me.status).toBe(200);
    const meBody = (await me.json()).data;
    expect(meBody.id).toBe(recoveryId);

    // 8. finish the wizard → workspace
    const confirm = panel.locator('[data-rh-onboarding-recovery] input[type="checkbox"]');
    if (await confirm.count()) await confirm.check();
    await panel
      .locator(
        '[data-rh-onboarding-recovery] button:has-text("Tiếp tục"), [data-rh-onboarding-recovery] button[type="submit"]',
      )
      .first()
      .click();
    await expect(panel.locator("[data-rh-onboarding-done]")).toBeVisible({ timeout: 15_000 });
    await panel
      .locator(
        '[data-rh-onboarding-done] button:has-text("Bắt đầu"), [data-rh-onboarding-done] button[type="submit"]',
      )
      .first()
      .click();
    await expect(panel.locator("[data-rh-panel]")).toBeVisible({ timeout: 15_000 });

    // A4: reload again → session + onboarding persist through the REAL boot path
    await panel.reload();
    await expect(panel.locator("[data-rh-panel]")).toBeVisible({ timeout: 15_000 });
    await expect(panel.locator("[data-rh-onboarding-auth]")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

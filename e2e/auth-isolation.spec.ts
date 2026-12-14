/**
 * FE-32 VAL-07 — Account switch isolation (FR-ACC-04 purge protocol).
 *
 * A session-revoked stream (USER_SUSPENDED → policy "session-purge") runs the
 * master purge: identity, drafts, outbox and conversations are wiped so user
 * B never sees any of A's data on this device.
 */
import { expect, test } from "@playwright/test";
import path from "node:path";
import {
  defaultAuthedSeeds,
  launchExtensionContext,
  openPanelIn,
  localStorageGet,
  storageKeys,
  type PanelRig,
} from "./fixtures/harness";
import { installMockBackend, shouldUseMockBackend } from "./fixtures/mock-backend";

test.skip(!shouldUseMockBackend(), "mock-only journey (staging mode drives the real BE)");

const rigs: PanelRig[] = [];
test.afterEach(async () => {
  await Promise.allSettled(rigs.splice(0).map((rig) => rig.close()));
});

test("session revoked mid-use → full purge; account B starts with zero of A's data", async () => {
  const context = await launchExtensionContext(
    path.join(".test-reports", "e2e-profiles", `isolation-${Date.now()}`),
  );
  installMockBackend(context, {
    stream: {
      kind: "error",
      code: "USER_SUSPENDED",
      detail: "Tài khoản đã bị khóa",
    },
  });
  const rig = await openPanelIn(context, defaultAuthedSeeds());
  rigs.push(rig);
  const { page } = rig;

  // User A composes a draft (persisted under `readhead_draft.<hash>`).
  await page.locator("[data-rh-composer-input]").fill("Dữ liệu riêng của A");
  await expect
    .poll(async () => (await storageKeys(page)).some((key) => key.startsWith("readhead_draft.")))
    .toBe(true);

  // The turn dies with USER_SUSPENDED → session-purge → master purge runs.
  await page.locator("[data-rh-composer-send]").click();

  // The auth gate re-owns the surface: the wizard opens at the profile step.
  await expect(page.locator("[data-rh-onboarding]")).toBeVisible({ timeout: 15_000 });

  // Nothing of A's survives the handover: identity gone, drafts purged.
  const keys = await storageKeys(page);
  expect(await localStorageGet(page, "readhead_auth")).toBeNull();
  expect(keys.some((key) => key.startsWith("readhead_draft."))).toBe(false);

  // Account B arrives (fresh identity) — the composer/timeline contain none
  // of A's conversation or draft, and no recovery banner claims A's draft.
  await page.evaluate(async () => {
    localStorage.setItem(
      "readhead_auth",
      JSON.stringify({ userId: "aaaaaaaa-1111-4222-8333-444444444444" }),
    );
  });
  await page.reload();

  await expect(page.locator("[data-rh-composer]")).toBeVisible();
  await expect(page.locator("[data-rh-composer-input]")).toHaveValue("");
  await expect(page.locator("[data-rh-messages]")).toHaveCount(0);
  await expect(page.locator("[data-rh-draft-recovery]")).toHaveCount(0);
});

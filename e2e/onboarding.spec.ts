/**
 * FE-32 journey 1 (VAL-01) — Onboarding wizard to first ready state (FE-25).
 *
 * The wizard owns the surface until setup completes; an existing identity
 * fast-paths (never re-runs). BYOK is NOT part of the wizard (Spec v2: the
 * Web Portal owns keys) — the Done step only points at it.
 */
import { expect, test } from "@playwright/test";
import path from "node:path";
import {
  defaultAuthedSeeds,
  launchExtensionContext,
  openPanelIn,
  type PanelRig,
  type PanelSeeds,
} from "./fixtures/harness";
import {
  installMockBackend,
  shouldUseMockBackend,
  type MockBackend,
} from "./fixtures/mock-backend";

test.skip(!shouldUseMockBackend(), "mock-only journey (staging mode drives the real BE)");

const rigs: PanelRig[] = [];
test.afterEach(async () => {
  await Promise.allSettled(rigs.splice(0).map((rig) => rig.close()));
});

async function launch(seeds: PanelSeeds): Promise<{
  rig: PanelRig;
  backend: MockBackend;
}> {
  const context = await launchExtensionContext(
    path.join(".test-reports", "e2e-profiles", `onboarding-${Date.now()}-${Math.random().toString(36).slice(2)}`),
  );
  const backend = installMockBackend(context);
  const rig = await openPanelIn(context, seeds);
  rigs.push(rig);
  return { rig, backend };
}

test("fresh profile: auth → profile → recovery → done → composer; onboarding persisted", async () => {
  // FE-37: the token handoff is already applied (the E2E cannot drive the
  // real Web Portal sign-in), so the wizard Auth step reads as connected.
  const { rig, backend } = await launch({ extensionRefresh: "e2e-handoff-refresh" });
  const { page } = rig;

  // Auth gate: no identity → the wizard owns the surface (A6.2).
  const wizard = page.locator("[data-rh-onboarding]");
  await expect(wizard).toBeVisible();

  // Step 0 (FE-37) — Auth: persisted handoff session → connected → continue.
  await expect(page.locator("[data-rh-onboarding-auth-connected]")).toBeVisible();
  await page.locator("[data-rh-onboarding-auth-next]").click();

  // Step 1 - named profile (client-generated UUID reused across retries).
  await wizard.locator("input[type=text]").first().fill("E2E Tester");
  await wizard.locator("[data-rh-onboarding-submit]").click();

  // The POST reuses the client-minted UUID and the profile name.
  const posted = backend.lastBody("POST /api/v1/profiles") as {
    full_name?: string;
    profile_id?: string;
  } | null;
  expect(posted?.full_name).toBe("E2E Tester");
  expect(posted?.profile_id).toMatch(/^[0-9a-f-]{36}$/);

  // Step 2 — Recovery ID: the identity echoes the client's profile UUID.
  const recoveryId = page.locator("[data-rh-onboarding-recovery-id]");
  await expect(recoveryId).toHaveText(posted?.profile_id ?? "");

  await page.locator("[data-rh-onboarding-recovery] input[type=checkbox]").check();
  await page.locator("[data-rh-onboarding-recovery-next]").click();

  // Step 3 — Done: BYOK pointer only, then finish into the reading surface.
  await expect(page.locator("[data-rh-onboarding-done]")).toBeVisible();
  await page.locator("[data-rh-onboarding-finish]").click();

  await expect(page.locator("[data-rh-composer]")).toBeVisible();
  await expect(wizard).not.toBeVisible();

  const onboarding = await page.evaluate(() =>
    chrome.storage.local.get("readhead_onboarding"),
  );
  expect(
    (onboarding["readhead_onboarding"] as { onboarding_completed?: boolean })
      .onboarding_completed,
  ).toBe(true);
});

test("existing identity fast-path: wizard never re-opens and completion is self-healed", async () => {
  // Identity seeded WITHOUT an onboarding record — the boot fast-path marks
  // completion itself (install/crash recovery contract, FE-25).
  const { rig } = await launch(defaultAuthedSeeds({ onboarding: undefined }));
  const { page } = rig;

  await expect(page.locator("[data-rh-composer]")).toBeVisible();
  await expect(page.locator("[data-rh-onboarding]")).not.toBeVisible();

  const onboarding = await page.evaluate(() =>
    chrome.storage.local.get("readhead_onboarding"),
  );
  expect(
    (onboarding["readhead_onboarding"] as { onboarding_completed?: boolean })
      .onboarding_completed,
  ).toBe(true);
});

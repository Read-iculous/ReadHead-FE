/**
 * FE-32 journey 3 (VAL-05 SyRS offline variant) — Offline draft resilience
 * (FE-17): draft survives offline reloads, and reconnect NEVER auto-sends.
 */
import { expect, test } from "@playwright/test";
import path from "node:path";
import {
  defaultAuthedSeeds,
  launchExtensionContext,
  openPanelIn,
  storageKeys,
  type PanelRig,
} from "./fixtures/harness";
import {
  installMockBackend,
  shouldUseMockBackend,
  type MockBackend,
} from "./fixtures/mock-backend";

test.skip(!shouldUseMockBackend(), "mock-only journey (staging mode drives the real BE)");

const STREAM_KEY = "POST /api/v1/ai/stream";

const rigs: PanelRig[] = [];
test.afterEach(async () => {
  await Promise.allSettled(rigs.splice(0).map((rig) => rig.close()));
});

async function launch(): Promise<{ rig: PanelRig; backend: MockBackend }> {
  const context = await launchExtensionContext(
    path.join(".test-reports", "e2e-profiles", `offline-${Date.now()}`),
  );
  const backend = installMockBackend(context);
  const rig = await openPanelIn(context, defaultAuthedSeeds());
  rigs.push(rig);
  return { rig, backend };
}

test("go offline mid-compose → banner + draft persisted → reload restores it → reconnect never auto-sends", async () => {
  const { rig, backend } = await launch();
  const { context, page } = rig;

  // Compose while online: the draft debounce (300ms) persists it locally.
  const composer = page.locator("[data-rh-composer-input]");
  await composer.fill("Ghi chú nháp của tôi khi mất mạng");
  await expect
    .poll(async () => (await storageKeys(page)).some((key) => key.startsWith("readhead_draft.")))
    .toBe(true);

  // Offline: the device-local banner renders (no BE dependency).
  await context.setOffline(true);
  await expect(page.locator("[data-rh-offline-banner]")).toBeVisible();

  // A crash/relaunch equivalent: reload while still offline.
  await page.reload();
  await expect(page.locator("[data-rh-composer-input]")).toHaveValue(
    "Ghi chú nháp của tôi khi mất mạng",
  );
  // Draft-recovery notice explains what came back.
  await expect(page.locator("[data-rh-draft-recovery]")).toBeVisible();

  // FR-ERR-04: recovery NEVER auto-sends — nothing streams offline.
  expect(backend.count(STREAM_KEY)).toBe(0);

  // Reconnecting is also silent: the draft waits for the user.
  await context.setOffline(false);
  await expect(page.locator("[data-rh-offline-banner]")).not.toBeVisible({ timeout: 7_000 });
  await expect(page.locator("[data-rh-composer-input]")).toHaveValue(
    "Ghi chú nháp của tôi khi mất mạng",
  );
  expect(backend.count(STREAM_KEY)).toBe(0);
});

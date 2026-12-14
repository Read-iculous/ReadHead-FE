/**
 * FE-32 journey 4 (VAL-06) — Multi-device sync conflict resolution
 * (FE-18 / ADR-13): a stale `POST /sync/push` returns 409 SYNC_CONFLICT →
 * ConflictResolverModal → resolve keep-mine (merged push) → re-push succeeds.
 *
 * The outbox item is seeded through the REAL IndexedDB store
 * (`readhead_sync`/`sync_outbox`) so the shipped flush path consumes it.
 */
import { expect, test } from "@playwright/test";
import path from "node:path";
import {
  defaultAuthedSeeds,
  launchExtensionContext,
  openPanelIn,
  type PanelRig,
} from "./fixtures/harness";
import {
  FIXTURE_SETTINGS,
  installMockBackend,
  shouldUseMockBackend,
  type MockBackend,
} from "./fixtures/mock-backend";

test.skip(!shouldUseMockBackend(), "mock-only journey (staging mode drives the real BE)");

const PUSH_KEY = "POST /api/v1/sync/push";

const rigs: PanelRig[] = [];
test.afterEach(async () => {
  await Promise.allSettled(rigs.splice(0).map((rig) => rig.close()));
});

test("409 SYNC_CONFLICT → modal diff → keep-mine (merged push) → re-push succeeds", async () => {
  const context = await launchExtensionContext(
    path.join(".test-reports", "e2e-profiles", `conflict-${Date.now()}`),
  );
  // Server truth: ui_language "vi" @ v5 — the queued local mutation ("en",
  // base_version 4) is stale → the BE answers 409 with its server_record.
  const backend: MockBackend = installMockBackend(context, {
    pushConflict: {
      server_record: {
        id: FIXTURE_SETTINGS.id,
        version: 5,
        is_deleted: false,
        updated_at: "2026-12-08T09:00:00.000Z",
        payload: { ...FIXTURE_SETTINGS, ui_language: "vi" },
      },
      client_version: 4,
    },
  });
  const rig = await openPanelIn(
    context,
    defaultAuthedSeeds({
      settings: { ...FIXTURE_SETTINGS, ui_language: "en" },
      outboxItem: {
        id: 1,
        queued_at: Date.now(),
        entity_type: "settings",
        action: "update",
        entity_id: FIXTURE_SETTINGS.id,
        base_version: 4,
        payload: { version: 4, ui_language: "en" },
      },
    }),
  );
  rigs.push(rig);
  const { page } = rig;

  // Leader boot cycle flushes the outbox → 409 → conflict raised & queue paused.
  const resolveButton = page.locator("[data-rh-conflict-push-merged]");
  await expect(resolveButton).toBeVisible({ timeout: 15_000 });
  expect(backend.count(PUSH_KEY)).toBe(1);

  // The other device never changes again — only the FIRST push conflicts.
  backend.state.pushConflict = null;

  // Keep-mine: the per-field diff defaults to the local value and re-pushes
  // the merged settings under a bumped version.
  await resolveButton.click();

  await expect
    .poll(() => backend.count(PUSH_KEY), { timeout: 10_000 })
    .toBe(2);
  const rePush = backend.lastBody(PUSH_KEY) as {
    mutations?: Array<{ entity_type: string; payload?: { ui_language?: string } }>;
  };
  expect(rePush.mutations?.[0]?.entity_type).toBe("settings");
  expect(rePush.mutations?.[0]?.payload?.ui_language).toBe("en");

  // Resolution clears the paused state: modal gone.
  await expect(resolveButton).not.toBeVisible();
});

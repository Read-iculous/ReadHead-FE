/**
 * FE-32 — extension harness.
 *
 * Side Panel automation feasibility (spec §Scenarios): Chrome's native side
 * panel has no first-class Playwright page handle. Per the spec's sanctioned
 * fallback, the journeys drive the REAL Side Panel React tree by opening the
 * packed extension's own side panel document
 * (`chrome-extension://<id>/src/extension/sidepanel/index.html`) as a normal
 * tab — the exact surface `scripts/smoke-extension.mjs` already mounts.
 *
 * Seeding discipline: `chrome.storage.local` writes are async IPC, so seeding
 * races the panel's storage-first boot. The harness therefore loads the panel
 * once (init script stubs `chrome.tabs.query` synchronously), seeds the REAL
 * client storage via `page.evaluate`, then reloads — the second boot reads
 * fully-seeded state through the shipped boot path. No production code is
 * modified: the journeys exercise the shipped bundle, not a test double.
 */
import { chromium, type BrowserContext, type Page } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FIXTURE_SETTINGS, FIXTURE_USER } from "./mock-backend";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const DIST_EXTENSION = path.join(repoRoot, "dist-extension");

/** The fixture reading tab the panel binds to (tabs.query stub). */
export const FIXTURE_TAB = {
  id: 4242,
  url: "https://example.com/articles/deep-reading",
  title: "Deep Reading — a fixture article",
} as const;

/** ~120-word article so extraction-sensitive flows see a full page. */
export const FIXTURE_ARTICLE_TEXT = `${"The intelligent reading assistant watches how readers move through long documents and offers help only when the reader slows down, revisits a passage, or explicitly asks for it. ".repeat(6)}Đoạn văn này cũng đảm bảo nội dung đủ dài cho mọi luồng kiểm tra trích xuất của bộ-suite E2E.`;

export const FIXTURE_IDENTITY = { userId: FIXTURE_USER.id };

export const FIXTURE_ONBOARDING_DONE = {
  step: "done",
  onboarding_completed: true,
  draft: {},
};

export const FIXTURE_SESSION_ID = "5d3f2a10-7b6c-4e2e-9c2f-3f5a6b7c8d99";

export interface PanelSeeds {
  /**
   * Identity — persisted under `readhead_auth` in the panel page's
   * localStorage (the extension surfaces share one origin; `getIdentityStore`
   * is still the localStorage-backed default — the adapter swap is not wired
   * in production, see the FE-32 notes). `chrome.storage.local` is NOT where
   * the auth store reads from.
   */
  identity?: object;
  /** `readhead_onboarding` — wizard progress (chrome.storage.local). */
  onboarding?: object;
  /** `readhead_settings` — the settings cache the store paints from (chrome.storage.local). */
  settings?: object;
  /** `readhead_tabcontext` — persisted tab context incl. the article snapshot (chrome.storage.local). */
  tabContext?: object;
  /**
   * FE-37: persisted extension refresh token (`readhead_ext_refresh`) — a
   * completed Web Portal token handoff; the wizard Auth step then reads as
   * connected and "Tiếp tục" advances to the profile step.
   */
  extensionRefresh?: string;
  /** A pre-queued sync outbox mutation (conflict journey) - IndexedDB `readhead_sync`. */
  outboxItem?: object;
}

export interface PanelRig {
  context: BrowserContext;
  page: Page;
  extensionId: string;
  close(): Promise<void>;
}

export async function launchExtensionContext(userDataDir: string): Promise<BrowserContext> {
  return chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: true,
    args: [
      `--disable-extensions-except=${DIST_EXTENSION}`,
      `--load-extension=${DIST_EXTENSION}`,
    ],
  });
}

/**
 * Default seeds for an AUTHED, onboarded panel bound to the fixture article:
 * every authed journey (ask-AI / offline / conflict / isolation) starts here.
 */
export function defaultAuthedSeeds(overrides: PanelSeeds = {}): PanelSeeds {
  return {
    identity: FIXTURE_IDENTITY,
    onboarding: FIXTURE_ONBOARDING_DONE,
    settings: FIXTURE_SETTINGS,
    ...overrides,
  };
}

/** Launch the packed extension and open the Side Panel page, fully seeded. */
export async function openPanel(seeds: PanelSeeds, userDataDir: string): Promise<PanelRig> {
  const context = await launchExtensionContext(userDataDir);
  return openPanelIn(context, seeds);
}

export async function openPanelIn(context: BrowserContext, seeds: PanelSeeds): Promise<PanelRig> {
  // Synchronous stub: the panel's TabIsolationCoordinator binds to the
  // fixture reading tab instead of the harness tab itself (the spec's
  // documented Side Panel automation fallback).
  await context.addInitScript({ content: TABS_STUB_SCRIPT });

  const page = await context.newPage();
  const extensionId = await extensionIdOf(context);
  await page.goto(`chrome-extension://${extensionId}/src/extension/sidepanel/index.html`);

  const storageSeeds: Record<string, unknown> = {};
  if (seeds.onboarding) storageSeeds["readhead_onboarding"] = seeds.onboarding;
  if (seeds.settings) storageSeeds["readhead_settings"] = seeds.settings;
  if (seeds.tabContext) storageSeeds["readhead_tabcontext"] = seeds.tabContext;
  if (seeds.extensionRefresh) storageSeeds["readhead_ext_refresh"] = seeds.extensionRefresh;

  const needsReload =
    Boolean(seeds.identity) || Object.keys(storageSeeds).length > 0 || Boolean(seeds.outboxItem);
  if (needsReload) {
    if (seeds.identity) {
      // The auth store reads through the localStorage identity store (the
      // shared chrome-extension://<id> origin) — NOT chrome.storage.
      await page.evaluate((identity) => {
        localStorage.setItem("readhead_auth", JSON.stringify(identity));
      }, seeds.identity);
    }
    if (Object.keys(storageSeeds).length > 0) {
      await page.evaluate((entries) => chrome.storage.local.set(entries), storageSeeds);
    }
    if (seeds.outboxItem) {
      await page.evaluate(
        (item) =>
          new Promise<void>((resolve) => {
            const request = indexedDB.open("readhead_sync", 1);
            request.onupgradeneeded = () => {
              request.result.createObjectStore("sync_outbox", {
                keyPath: "id",
                autoIncrement: true,
              });
            };
            request.onsuccess = () => {
              try {
                request.result
                  .transaction("sync_outbox", "readwrite")
                  .objectStore("sync_outbox")
                  .put(item);
              } catch {
                // Best-effort — the journey asserts the outcome, not the seed.
              }
              resolve();
            };
            request.onerror = () => resolve();
          }),
        seeds.outboxItem,
      );
    }
    await page.reload();
  }

  return { context, page, extensionId, close: () => context.close() };
}

async function extensionIdOf(context: BrowserContext): Promise<string> {
  const existing = context
    .serviceWorkers()
    .find((worker) => worker.url().includes("service-worker"));
  const worker =
    existing ?? (await context.waitForEvent("serviceworker", { timeout: 15_000 }));
  return new URL(worker.url()).host;
}

const TABS_STUB_SCRIPT = `(() => {
  if (chrome?.tabs) {
    try {
      chrome.tabs.query = async () => [${JSON.stringify({
        id: FIXTURE_TAB.id,
        url: FIXTURE_TAB.url,
        title: FIXTURE_TAB.title,
        active: true,
        index: 0,
        windowId: 1,
      })}];
    } catch {
      // API surface locked — the coordinator falls back to its own defaults.
    }
  }
})();`;

/** Read every remaining `chrome.storage.local` key (draft/purge assertions). */
export async function storageKeys(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        chrome.storage.local.get(null, (items) => resolve(Object.keys(items ?? {})));
      }),
  );
}

/** Read a localStorage entry on the extension-page origin (identity checks). */
export async function localStorageGet(page: Page, key: string): Promise<string | null> {
  return page.evaluate((k) => localStorage.getItem(k), key);
}

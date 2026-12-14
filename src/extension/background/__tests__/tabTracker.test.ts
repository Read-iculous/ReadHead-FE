/**
 * Tab tracker unit tests — the seeding/self-heal/promote contract added by
 * the real-stack F02 validation (2026-12-15): a tab that is already active
 * never fires tabs.onActivated, so a null `rh.activeTabId` used to drop
 * EVERY URL broadcast (panel stopped re-keying on SPA navigation).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Listener = (...args: never[]) => void;

const store: Record<string, unknown> = {};

const storageSession = {
  get: vi.fn(async (keys: string | string[] | null) => {
    const ks = keys === null ? Object.keys(store) : Array.isArray(keys) ? keys : [keys];
    const out: Record<string, unknown> = {};
    for (const k of ks) if (k in store) out[k] = store[k];
    return out;
  }),
  set: vi.fn(async (items: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(items)) store[k] = v;
  }),
  remove: vi.fn(async (keys: string | string[]) => {
    for (const k of Array.isArray(keys) ? keys : [keys]) delete store[k];
  }),
};

const tabsApi = {
  query: vi.fn(),
  get: vi.fn(),
};
const sentMessages: unknown[] = [];

vi.mock("@/extension/background/messageBus", () => ({
  sendMessage: vi.fn(async (message: unknown) => {
    sentMessages.push(message);
  }),
}));

const listeners: Record<string, Listener[]> = {};
const chromeMock = {
  storage: { session: storageSession },
  tabs: {
    ...tabsApi,
    onActivated: { addListener: (fn: Listener) => (listeners.activated ??= []).push(fn) },
    onUpdated: { addListener: (fn: Listener) => (listeners.updated ??= []).push(fn) },
    onRemoved: { addListener: (fn: Listener) => (listeners.removed ??= []).push(fn) },
  },
  runtime: { sendMessage: vi.fn() },
};
vi.stubGlobal("chrome", chromeMock);

import { registerTabTracker, seedActiveTab } from "@/extension/background/tabTracker";

function resetListeners(): void {
  for (const key of Object.keys(listeners)) delete listeners[key];
  sentMessages.length = 0;
  for (const k of Object.keys(store)) delete store[k];
  // registerTabTracker fires a background seedActiveTab(); default it to
  // "no window" so the seed never races the test's own expectations, then
  // each test overrides query BEFORE its listener call.
  tabsApi.query.mockReset().mockResolvedValue([]);
  tabsApi.get.mockReset();
}

function updatedListener(): (tabId: number, changeInfo: { url?: string; title?: string }, tab?: { active?: boolean; url?: string; title?: string }) => void {
  return listeners.updated![0] as never;
}
function removedListener(): (tabId: number) => void {
  return listeners.removed![0] as never;
}
/**
 * registerTabTracker wraps handlers in `void (async …)()` (fire-and-forget
 * listener contract), so direct calls resolve immediately — flush pending
 * microtasks before asserting.
 */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("tabTracker seeding (real-stack F02 fix)", () => {
  beforeEach(() => {
    resetListeners();
  });

  it("seeds rh.activeTabId from the already-active tab at boot", async () => {
    tabsApi.query.mockResolvedValue([{ id: 42, active: true, url: "http://x.test/" }]);
    await seedActiveTab();
    expect(store["rh.activeTabId"]).toBe(42);
  });

  it("self-heals a null tracker when an onUpdated tab is its window's active tab", async () => {
    registerTabTracker();
    store["rh.activeTabId"] = undefined; // never seeded
    tabsApi.get.mockResolvedValue({ id: 7, url: "http://spa.test/b", title: "B" });

    await updatedListener()(7, { url: "http://spa.test/b" }, { active: true, url: "http://spa.test/b" });
    await flush();

    expect(store["rh.activeTabId"]).toBe(7);
    expect(sentMessages).toContainEqual(
      expect.objectContaining({ type: "TAB_CONTEXT_SWITCHED", context: { tabId: 7, url: "http://spa.test/b", title: "B" } }),
    );
  });

  it("still drops broadcasts for non-active tabs when a tracker exists", async () => {
    registerTabTracker();
    store["rh.activeTabId"] = 7;
    tabsApi.get.mockResolvedValue({ id: 9, url: "http://other.test/" });

    await updatedListener()(9, { url: "http://other.test/" }, { active: false });
    await flush();

    expect(sentMessages).toHaveLength(0);
  });

  it("promotes the next active tab when the tracked tab closes", async () => {
    registerTabTracker();
    store["rh.activeTabId"] = 7;
    tabsApi.query.mockResolvedValue([{ id: 12, active: true, url: "http://next.test/", title: "N" }]);
    tabsApi.get.mockResolvedValue({ id: 12, url: "http://next.test/", title: "N" });

    await removedListener()(7);
    await flush();

    expect(store["rh.activeTabId"]).toBe(12);
    expect(sentMessages).toContainEqual(
      expect.objectContaining({ type: "TAB_CONTEXT_SWITCHED", context: { tabId: 12, url: "http://next.test/", title: "N" } }),
    );
  });

  it("clears the tracker when the tracked tab closes with no window left", async () => {
    registerTabTracker();
    store["rh.activeTabId"] = 7;
    tabsApi.query.mockResolvedValue([]);

    await removedListener()(7);
    await flush();

    expect(store["rh.activeTabId"]).toBeUndefined();
    expect(sentMessages).toHaveLength(0);
  });
});

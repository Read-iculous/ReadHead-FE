/**
 * Session purge tests (FE-17) — the master logout handler wipes ALL
 * per-user local state (drafts, chat conversations, tab context, cached
 * articles, settings cache, quiz caches) while device-scoped prefs survive;
 * in-flight calls are aborted. jsdom web adapters; streamRunner dynamic
 * import resolves to the real module (no streams running — no-op).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/extension/background/messageBus", () => ({
  sendMessage: vi.fn(async () => undefined),
  registerMessageBus: vi.fn(),
  onExtensionMessage: vi.fn(() => () => undefined),
}));

import { getStorageAdapter, getSessionStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { purgeLocalSessionData } from "@/shared/services/sessionPurgeService";
import { writeDraft } from "@/shared/services/draftRecoveryService";
import { useChatStore } from "@/shared/stores/useChatStore";
import { useTabContextStore } from "@/shared/stores/useTabContextStore";
import { useSettingsStore } from "@/shared/stores/useSettingsStore";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("purgeLocalSessionData (FR-ACC-04 handover)", () => {
  it("wipes drafts, chat, tab context, article cache and settings; keeps device prefs", async () => {
    // Seed per-user state.
    await writeDraft("https://example.com/a", "nháp của user A", "rs-1");
    useChatStore.setState({
      conversations: {
        "rs-1": { conversationId: null, turns: [{ id: "t", role: "user", text: "x", createdAt: "", streaming: false, citations: [] }] },
      },
      runningStreams: { "rs-1": true },
      busyModal: null,
    });
    useTabContextStore.setState({
      tabId: 3,
      pageUrl: "https://example.com/a",
      readingSessionId: "rs-1",
      draft: "nháp",
      article: { textContent: "bài viết", extractedAt: "2026-12-08T00:00:00Z" },
    });
    useSettingsStore.setState({ settings: { id: "s" } as never });
    await getStorageAdapter().set("readhead.article.3", { text: "cache" });
    await getStorageAdapter().set(STORAGE_KEYS.settings, { id: "s" });
    await getSessionStorageAdapter().set("quiz_3_rs-1", { status: "active" });
    localStorage.setItem(STORAGE_KEYS.masterEnabled, JSON.stringify(false)); // device-scoped

    await purgeLocalSessionData("logout");

    // User A's drafts are gone.
    await expect(getStorageAdapter().get("readhead_draft.00000000")).resolves.toBeNull();
    const keys = await getStorageAdapter().keys();
    expect(keys.some((key) => key.startsWith(STORAGE_KEYS.draftPrefix))).toBe(false);
    expect(keys.some((key) => key.startsWith(STORAGE_KEYS.articlePrefix))).toBe(false);
    // Chat + tab context + settings reset.
    expect(useChatStore.getState().conversations).toEqual({});
    expect(useTabContextStore.getState().draft).toBe("");
    expect(useTabContextStore.getState().tabId).toBeNull();
    expect(useSettingsStore.getState().settings).toBeNull();
    // Session-scoped quiz caches + dwell state wiped.
    expect(await getSessionStorageAdapter().keys()).not.toContain("quiz_3_rs-1");
    // Device-scoped prefs SURVIVE (not user identity data).
    expect(localStorage.getItem(STORAGE_KEYS.masterEnabled)).toBe(JSON.stringify(false));
  });

  it("useChatStore.purgeAll removes every conversation AND its persisted key", async () => {
    await getStorageAdapter().set("readhead.chat.rs-1", { turns: [] });
    await getStorageAdapter().set("readhead.chat.rs-2", { turns: [] });
    useChatStore.setState({
      conversations: {
        "rs-1": { conversationId: null, turns: [] },
        "rs-2": { conversationId: null, turns: [] },
      },
      runningStreams: {},
      busyModal: null,
    });
    useChatStore.getState().purgeAll();
    expect(useChatStore.getState().conversations).toEqual({});
    const keys = await getStorageAdapter().keys();
    expect(keys.filter((key) => key.startsWith("readhead.chat."))).toHaveLength(0);
  });
});

describe("purgeLocalSessionData — L8 additions", () => {
  it("also wipes the extension session secret, model picks, tab sessions and chat keys", async () => {
    const storage = getStorageAdapter();
    await storage.set(STORAGE_KEYS.extensionRefresh, "refresh-a");
    await storage.set(STORAGE_KEYS.activeModel, { provider: "openai" });
    await storage.set(STORAGE_KEYS.serverDefaultModel, { provider: "openai" });
    await storage.set(`${STORAGE_KEYS.tabSessionPrefix}3`, { pages: [] });
    await storage.set("readhead.chat.rs-orphan", { turns: [] });
    localStorage.setItem(STORAGE_KEYS.masterEnabled, JSON.stringify(false));

    await purgeLocalSessionData("logout");

    const keys = await storage.keys();
    expect(keys).not.toContain(STORAGE_KEYS.extensionRefresh);
    expect(keys).not.toContain(STORAGE_KEYS.activeModel);
    expect(keys).not.toContain(STORAGE_KEYS.serverDefaultModel);
    expect(keys.some((key) => key.startsWith(STORAGE_KEYS.tabSessionPrefix))).toBe(false);
    expect(keys).not.toContain("readhead.chat.rs-orphan");
    expect(localStorage.getItem(STORAGE_KEYS.masterEnabled)).toBe("false"); // device-scoped
  });

  it("memoryOnly resets the in-memory stores and leaves storage to the worker", async () => {
    const storage = getStorageAdapter();
    await storage.set(STORAGE_KEYS.settings, { id: "new-account" });
    useChatStore.setState({
      conversations: { "rs-1": { conversationId: null, turns: [] } },
      runningStreams: {},
      busyModal: null,
    });
    useTabContextStore.setState({ tabId: 3, draft: "nháp" });
    useSettingsStore.setState({ settings: { id: "old" } as never });

    await purgeLocalSessionData("logout", { memoryOnly: true });

    expect(useChatStore.getState().conversations).toEqual({});
    expect(useTabContextStore.getState().tabId).toBeNull();
    expect(useTabContextStore.getState().draft).toBe("");
    expect(useSettingsStore.getState().settings).toBeNull();
    // The worker's follow-up write (the new account's settings) survives.
    await expect(storage.get(STORAGE_KEYS.settings)).resolves.toEqual({ id: "new-account" });
  });
});

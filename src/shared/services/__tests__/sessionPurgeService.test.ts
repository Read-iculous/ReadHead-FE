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

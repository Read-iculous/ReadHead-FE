/**
 * Per-tab, per-page reading-session registry (L1/L6): one session per page
 * of a tab, LRU-bounded, legacy URL-agnostic records never adopted, and the
 * tab-close / boot-sweep cleanup drops the sessions' chat caches too.
 */
import { describe, expect, it } from "vitest";
import type { KvStorage } from "@/shared/services/storageAdapter";
import {
  MAX_PAGES_PER_TAB,
  dropTabSessions,
  forgetTabPageSession,
  getOrCreateTabSessionId,
  sweepClosedTabSessions,
  tabSessionKey,
} from "@/shared/services/tabSession";

function makeStorage() {
  const map = new Map<string, unknown>();
  const storage: KvStorage = {
    get: async <T,>(key: string) => (map.get(key) as T) ?? null,
    set: async <T,>(key: string, value: T) => {
      map.set(key, value);
    },
    remove: async (key: string) => {
      map.delete(key);
    },
    keys: async () => [...map.keys()],
  };
  return { storage, map };
}

function makeUuids() {
  let counter = 0;
  return () => `s-${(counter += 1)}`;
}

const A = "https://news.example/a";
const B = "https://news.example/b";

describe("getOrCreateTabSessionId — one session per page (L1)", () => {
  it("a link followed in the same tab gets a NEW session; Back returns to the old one", async () => {
    const { storage } = makeStorage();
    const uuid = makeUuids();
    const onA = await getOrCreateTabSessionId(storage, 1, A, uuid);
    const onB = await getOrCreateTabSessionId(storage, 1, B, uuid);
    expect(onB).not.toBe(onA);
    expect(await getOrCreateTabSessionId(storage, 1, A, uuid)).toBe(onA);
  });

  it("panel (raw tab URL) and content script (location.href) agree: fragment ignored", async () => {
    const { storage } = makeStorage();
    const uuid = makeUuids();
    const panel = await getOrCreateTabSessionId(storage, 1, `${A}#comments`, uuid);
    const content = await getOrCreateTabSessionId(storage, 1, A, uuid);
    expect(content).toBe(panel);
  });

  it("tabs never share a session for the same page", async () => {
    const { storage } = makeStorage();
    const uuid = makeUuids();
    expect(await getOrCreateTabSessionId(storage, 1, A, uuid)).not.toBe(
      await getOrCreateTabSessionId(storage, 2, A, uuid),
    );
  });

  it("evicts the least recently used page and drops its chat cache", async () => {
    const { storage, map } = makeStorage();
    const uuid = makeUuids();
    const first = await getOrCreateTabSessionId(storage, 1, `${A}?p=0`, uuid);
    map.set(`readhead.chat.${first}`, { conversationId: "c-0", turns: [] });
    for (let i = 1; i <= MAX_PAGES_PER_TAB; i += 1) {
      await getOrCreateTabSessionId(storage, 1, `${A}?p=${i}`, uuid);
    }
    expect(map.has(`readhead.chat.${first}`)).toBe(false);
    const record = map.get(tabSessionKey(1)) as { pages: unknown[] };
    expect(record.pages).toHaveLength(MAX_PAGES_PER_TAB);
    // The evicted page mints a fresh session if visited again.
    expect(await getOrCreateTabSessionId(storage, 1, `${A}?p=0`, uuid)).not.toBe(first);
  });

  it("never adopts a legacy URL-agnostic record (the cross-page leak) and drops its chat", async () => {
    const { storage, map } = makeStorage();
    map.set(tabSessionKey(5), { sessionId: "legacy" });
    map.set("readhead.chat.legacy", { conversationId: "other-page", turns: [] });
    const id = await getOrCreateTabSessionId(storage, 5, A, makeUuids());
    expect(id).not.toBe("legacy");
    expect(map.has("readhead.chat.legacy")).toBe(false);
  });

  it("storage failures still return a usable id", async () => {
    const failing: KvStorage = {
      get: () => Promise.reject(new Error("boom")),
      set: () => Promise.reject(new Error("boom")),
      remove: () => Promise.reject(new Error("boom")),
      keys: () => Promise.reject(new Error("boom")),
    };
    expect(await getOrCreateTabSessionId(failing, 1, A, makeUuids())).toBe("s-1");
    await expect(dropTabSessions(failing, 1)).resolves.toBeUndefined();
    await expect(sweepClosedTabSessions(failing, new Set())).resolves.toBe(0);
  });
});

describe("forgetTabPageSession — clear conversation", () => {
  it("forgets only the current page and drops its chat cache", async () => {
    const { storage, map } = makeStorage();
    const uuid = makeUuids();
    const onA = await getOrCreateTabSessionId(storage, 1, A, uuid);
    const onB = await getOrCreateTabSessionId(storage, 1, B, uuid);
    map.set(`readhead.chat.${onA}`, { conversationId: "c-a", turns: [] });

    await forgetTabPageSession(storage, 1, A);
    expect(map.has(`readhead.chat.${onA}`)).toBe(false);
    expect(await getOrCreateTabSessionId(storage, 1, A, uuid)).not.toBe(onA);
    expect(await getOrCreateTabSessionId(storage, 1, B, uuid)).toBe(onB);
  });
});

describe("tab close + boot sweep (L6)", () => {
  it("dropTabSessions removes the record and every session's chat cache", async () => {
    const { storage, map } = makeStorage();
    const uuid = makeUuids();
    const onA = await getOrCreateTabSessionId(storage, 3, A, uuid);
    const onB = await getOrCreateTabSessionId(storage, 3, B, uuid);
    map.set(`readhead.chat.${onA}`, {});
    map.set(`readhead.chat.${onB}`, {});

    await dropTabSessions(storage, 3);
    expect(map.has(tabSessionKey(3))).toBe(false);
    expect(map.has(`readhead.chat.${onA}`)).toBe(false);
    expect(map.has(`readhead.chat.${onB}`)).toBe(false);
  });

  it("sweep keeps open tabs and drops every other record (incl. legacy and junk keys)", async () => {
    const { storage, map } = makeStorage();
    const uuid = makeUuids();
    const live = await getOrCreateTabSessionId(storage, 1, A, uuid);
    const stale = await getOrCreateTabSessionId(storage, 12, A, uuid);
    map.set(`readhead.chat.${stale}`, {});
    map.set(tabSessionKey(-1), { sessionId: "orphan" });
    map.set("readhead.tabsession.not-a-tab", { pages: [] });
    map.set("readhead_settings", { keep: true });

    const dropped = await sweepClosedTabSessions(storage, new Set([1]));
    expect(dropped).toBe(3);
    expect(await getOrCreateTabSessionId(storage, 1, A, uuid)).toBe(live);
    expect(map.has(tabSessionKey(12))).toBe(false);
    expect(map.has(`readhead.chat.${stale}`)).toBe(false);
    expect(map.has(tabSessionKey(-1))).toBe(false);
    expect(map.has("readhead.tabsession.not-a-tab")).toBe(false);
    expect(map.has("readhead_settings")).toBe(true);
  });
});

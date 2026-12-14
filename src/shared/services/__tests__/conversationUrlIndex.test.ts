/**
 * FE-35 — conversationUrlIndex: the local `page_url → conversation_id`
 * directory (per profile, LRU-capped) behind session-per-URL resumption.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearConversationIndex,
  conversationIndexKey,
  forgetConversation,
  lookupConversationForUrl,
  MAX_INDEX_ENTRIES,
  rememberConversationForUrl,
} from "@/shared/services/conversationUrlIndex";
import { setStorageAdapter, type KvStorage } from "@/shared/services/storageAdapter";

function mapAdapter(): KvStorage {
  const map = new Map<string, unknown>();
  return {
    async get<T>(key: string) {
      return (map.get(key) as T | undefined) ?? null;
    },
    async set<T>(key: string, value: T) {
      map.set(key, value);
    },
    async remove(key: string) {
      map.delete(key);
    },
    async keys() {
      return [...map.keys()];
    },
  };
}

beforeEach(() => {
  setStorageAdapter(mapAdapter());
});

describe("remember/lookup roundtrip", () => {
  it("resolves the conversation bound to the exact URL", async () => {
    const url = "https://example.com/article?a=1";
    await rememberConversationForUrl("user-1", url, "conv-1");
    await expect(lookupConversationForUrl("user-1", url)).resolves.toBe("conv-1");
  });

  it("hits across fragment variants, misses for a different path (F11-C9)", async () => {
    // F11-C9: the fragment is NOT page identity — `…#section` resumes the
    // conversation remembered for `…`; a different path is still a new page.
    await rememberConversationForUrl("user-1", "https://example.com/a", "conv-1");
    await expect(lookupConversationForUrl("user-1", "https://example.com/a#section")).resolves.toBe("conv-1");
    await expect(lookupConversationForUrl("user-1", "https://example.com/a#other")).resolves.toBe("conv-1");
    await expect(lookupConversationForUrl("user-1", "https://example.com/b")).resolves.toBeNull();
    // The query string IS identity (BE exact-match semantics).
    await expect(lookupConversationForUrl("user-1", "https://example.com/a?utm=x")).resolves.toBeNull();
  });

  it("is per-profile: user B never sees user A's mappings", async () => {
    await rememberConversationForUrl("user-a", "https://example.com/x", "conv-a");
    await expect(lookupConversationForUrl("user-b", "https://example.com/x")).resolves.toBeNull();
  });

  it("refreshes an existing mapping (same URL, new conversation)", async () => {
    await rememberConversationForUrl("u", "https://e.com/p", "conv-old");
    await rememberConversationForUrl("u", "https://e.com/p", "conv-new");
    await expect(lookupConversationForUrl("u", "https://e.com/p")).resolves.toBe("conv-new");
  });

  it("guards empty inputs without throwing", async () => {
    await rememberConversationForUrl("", "https://e.com", "conv-1");
    await expect(lookupConversationForUrl("", "https://e.com")).resolves.toBeNull();
    await expect(lookupConversationForUrl("u", "")).resolves.toBeNull();
  });
});

describe("LRU cap + eviction", () => {
  it("trims the oldest entries beyond MAX_INDEX_ENTRIES", async () => {
    for (let i = 0; i < MAX_INDEX_ENTRIES + 10; i += 1) {
      await rememberConversationForUrl("u", `https://e.com/p${i}`, `conv-${i}`);
      // Ensure strictly increasing updatedAt ordering.
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    // Oldest 10 evicted, newest retained.
    await expect(lookupConversationForUrl("u", "https://e.com/p0")).resolves.toBeNull();
    await expect(lookupConversationForUrl("u", `https://e.com/p${MAX_INDEX_ENTRIES + 9}`)).resolves.toBe(
      `conv-${MAX_INDEX_ENTRIES + 9}`,
    );
  });

  it("refreshing a URL keeps it young (LRU, not FIFO)", async () => {
    await rememberConversationForUrl("u", "https://e.com/old", "conv-old");
    for (let i = 0; i < MAX_INDEX_ENTRIES; i += 1) {
      await rememberConversationForUrl("u", `https://e.com/fill-${i}`, `conv-${i}`);
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    // The old entry was written first and never refreshed → evicted.
    await expect(lookupConversationForUrl("u", "https://e.com/old")).resolves.toBeNull();

    // But a refreshed entry survives an identical fill.
    await rememberConversationForUrl("u", "https://e.com/young", "conv-young");
    for (let i = 0; i < 5; i += 1) {
      await rememberConversationForUrl("u", "https://e.com/young", "conv-young");
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    for (let i = 0; i < 5; i += 1) {
      await rememberConversationForUrl("u", `https://e.com/tail-${i}`, `conv-tail-${i}`);
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    await expect(lookupConversationForUrl("u", "https://e.com/young")).resolves.toBe("conv-young");
  });
});

describe("forget + clear", () => {
  it("forget removes every URL entry pointing at the conversation", async () => {
    await rememberConversationForUrl("u", "https://e.com/a", "conv-gone");
    await rememberConversationForUrl("u", "https://e.com/b", "conv-keep");
    await forgetConversation("u", "conv-gone");
    await expect(lookupConversationForUrl("u", "https://e.com/a")).resolves.toBeNull();
    await expect(lookupConversationForUrl("u", "https://e.com/b")).resolves.toBe("conv-keep");
  });

  it("clear wipes the whole profile index (purge protocol)", async () => {
    await rememberConversationForUrl("u", "https://e.com/a", "conv-1");
    await clearConversationIndex("u");
    await expect(lookupConversationForUrl("u", "https://e.com/a")).resolves.toBeNull();
    expect(await (await import("@/shared/services/storageAdapter")).getStorageAdapter().keys()).not.toContain(
      conversationIndexKey("u"),
    );
  });
});

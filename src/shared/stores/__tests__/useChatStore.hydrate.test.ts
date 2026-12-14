/**
 * F03-C5 — useChatStore crash recovery: a turn persisted with
 * `streaming: true` (context died mid-stream — extension update/reload) is
 * settled as INTERRUPTED on hydrate/hydrateOne, keeping the partial text
 * (contract §8) so the manual Retry affordance renders.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { useChatStore } from "@/shared/stores/useChatStore";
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

let adapter: KvStorage;

beforeEach(() => {
  adapter = mapAdapter();
  setStorageAdapter(adapter);
  useChatStore.setState({ conversations: {}, runningStreams: {}, busyModal: null });
});

describe("hydrate — orphan streaming turns (F03-C5)", () => {
  it("settles a persisted streaming turn as interrupted, partial text kept", async () => {
    await adapter.set("readhead.chat.sess-crash", {
      conversationId: null,
      turns: [
        { id: "t1", role: "user", text: "Giải thích trang này", createdAt: "2026-12-15T10:00:00Z", streaming: false, citations: [] },
        {
          id: "t2",
          role: "assistant",
          text: "Đây là phần trả lời bị đứt giữa chừng",
          createdAt: "2026-12-15T10:00:01Z",
          streaming: true, // ← context died before finishTurn
          citations: [],
        },
      ],
    });

    await useChatStore.getState().hydrate();

    const turns = useChatStore.getState().conversations["sess-crash"]?.turns ?? [];
    expect(turns).toHaveLength(2);
    expect(turns[1]?.streaming).toBe(false);
    expect(turns[1]?.interrupted).toBe(true);
    expect(turns[1]?.text).toContain("bị đứt"); // partial NEVER discarded (§8)
    expect(turns[0]?.interrupted).toBeUndefined(); // user turn untouched
  });

  it("leaves fully settled persisted turns untouched", async () => {
    await adapter.set("readhead.chat.sess-ok", {
      conversationId: null,
      turns: [
        { id: "t1", role: "assistant", text: "hoàn chỉnh", createdAt: "2026-12-15T10:00:00Z", streaming: false, citations: [] },
      ],
    });

    await useChatStore.getState().hydrate();

    const turns = useChatStore.getState().conversations["sess-ok"]?.turns ?? [];
    expect(turns[0]?.streaming).toBe(false);
    expect(turns[0]?.interrupted).toBeUndefined();
  });

  it("hydrateOne adopts an orphan the same way (external write after crash)", async () => {
    await adapter.set("readhead.chat.sess-ext", {
      conversationId: null,
      turns: [
        { id: "t2", role: "assistant", text: "part", createdAt: "2026-12-15T10:00:00Z", streaming: true, citations: [] },
      ],
    });

    await useChatStore.getState().hydrateOne("sess-ext");

    const turns = useChatStore.getState().conversations["sess-ext"]?.turns ?? [];
    expect(turns[0]?.streaming).toBe(false);
    expect(turns[0]?.interrupted).toBe(true);
  });
});

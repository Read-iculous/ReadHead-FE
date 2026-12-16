/**
 * FE-33 — chatTurnRecorder: read-modify-write merges of quick-action turns
 * into the persisted `readhead.chat.<sessionId>` record (shared with the
 * panel's zustand store persist).
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  loadConversationId,
  recordConversationId,
  recordTurnEnd,
  recordTurnStart,
} from "@/shared/services/chatTurnRecorder";
import {
  createWebStorageAdapter,
  setStorageAdapter,
  type KvStorage,
} from "@/shared/services/storageAdapter";
import { CHAT_KEY_PREFIX, type ChatConversation } from "@/shared/stores/useChatStore";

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

async function readRecord(sessionId: string): Promise<ChatConversation | null> {
  const adapter = (await import("@/shared/services/storageAdapter")).getStorageAdapter();
  return adapter.get<ChatConversation>(`${CHAT_KEY_PREFIX}${sessionId}`);
}

let adapter: KvStorage;

beforeEach(() => {
  adapter = mapAdapter();
  setStorageAdapter(adapter);
});

describe("recordTurnStart (FE-33)", () => {
  it("appends a user turn + streaming assistant row and persists them", async () => {
    const ids = await recordTurnStart("sess-1", "Giải thích: \"đoạn văn\"");

    const record = await readRecord("sess-1");
    expect(record).not.toBeNull();
    expect(record!.turns).toHaveLength(2);
    // L9: the question is a task label — marked so the panel offers no chat Retry.
    expect(record!.turns[0]).toMatchObject({
      role: "user",
      text: 'Giải thích: "đoạn văn"',
      streaming: false,
      origin: "quick-action",
    });
    expect(record!.turns[1]).toMatchObject({ id: ids.assistantTurnId, role: "assistant", text: "", streaming: true });
  });

  it("merges with turns an open panel wrote between calls (no clobber)", async () => {
    await recordTurnStart("sess-1", "Tóm tắt toàn bài");

    // Panel-side write lands between the recorder's calls: a panel turn.
    const existing = (await readRecord("sess-1"))!;
    existing.turns.push({
      id: "panel-turn",
      role: "user",
      text: "Câu hỏi từ panel",
      createdAt: new Date().toISOString(),
      streaming: false,
      citations: [],
    });
    await adapter.set(`${CHAT_KEY_PREFIX}sess-1`, existing);

    const { assistantTurnId } = await recordTurnStart("sess-1", "Dịch: \"hello\"");
    const record = (await readRecord("sess-1"))!;
    expect(record.turns.map((turn) => turn.id)).toContain("panel-turn");
    expect(record.turns.at(-1)!.id).toBe(assistantTurnId);
  });

  it("treats a corrupt record as empty instead of throwing", async () => {
    await adapter.set(`${CHAT_KEY_PREFIX}sess-1`, { nonsense: true });
    await expect(recordTurnStart("sess-1", "x")).resolves.toBeTruthy();
    const record = (await readRecord("sess-1"))!;
    expect(record.turns).toHaveLength(2);
  });
});

describe("recordTurnEnd (FE-33)", () => {
  it("maps done meta onto the assistant turn (messageId, tokens, incomplete)", async () => {
    const { assistantTurnId } = await recordTurnStart("sess-1", "Tóm tắt toàn bài");
    await recordTurnEnd("sess-1", assistantTurnId, {
      text: "Nội dung tóm tắt",
      doneMeta: {
        message_id: "msg-1",
        finish_reason: "length",
        provider: "openai",
        model: "gpt-4o-mini",
        total_tokens: 42,
        input_tokens: 30,
        output_tokens: 12,
        is_grounded: true,
        uncertainty_flag: true,
        grounding_notes: null,
      },
      citations: [
        { source_id: "p-1", text_snippet: "s", is_grounded: true, confidence: null },
        { source_id: "p-1", text_snippet: "s-dup", is_grounded: true, confidence: null },
      ],
    });

    const turn = (await readRecord("sess-1"))!.turns[1];
    expect(turn.streaming).toBe(false);
    expect(turn.messageId).toBe("msg-1");
    expect(turn.incomplete).toBe(true);
    expect(turn.uncertaintyFlag).toBe(true);
    expect(turn.tokens).toEqual({ total: 42, input: 30, output: 12 });
    // Duplicate citations are deduped by source_id.
    expect(turn.citations).toHaveLength(1);
  });

  it("records the error and KEEPS the partial text", async () => {
    const { assistantTurnId } = await recordTurnStart("sess-1", "Giải thích: \"x\"");
    await recordTurnEnd("sess-1", assistantTurnId, {
      text: "Phần đầu câu trả",
      error: { code: "UPSTREAM_KEY_INVALID", detail: "Key bị từ chối" },
    });

    const turn = (await readRecord("sess-1"))!.turns[1];
    expect(turn.text).toBe("Phần đầu câu trả");
    expect(turn.error).toEqual({ code: "UPSTREAM_KEY_INVALID", detail: "Key bị từ chối" });
    expect(turn.streaming).toBe(false);
  });

  it("marks interrupted / settled turns and caps at MAX_PERSISTED_TURNS", async () => {
    const { assistantTurnId } = await recordTurnStart("sess-1", "x");
    await recordTurnEnd("sess-1", assistantTurnId, { text: "một phần", interrupted: true });
    expect((await readRecord("sess-1"))!.turns[1].interrupted).toBe(true);

    // Fill beyond the cap: pre-seed 99 user turns + the 2 just written.
    const seeded: ChatConversation = { conversationId: null, turns: [] };
    for (let i = 0; i < 100; i += 1) {
      seeded.turns.push({
        id: `t-${i}`,
        role: "user",
        text: `turn ${i}`,
        createdAt: new Date().toISOString(),
        streaming: false,
        citations: [],
      });
    }
    await adapter.set(`${CHAT_KEY_PREFIX}sess-1`, seeded);
    const ids = await recordTurnStart("sess-1", "y");
    const record = (await readRecord("sess-1"))!;
    expect(record.turns.length).toBeLessThanOrEqual(100);
    expect(record.turns.at(-1)!.id).toBe(ids.assistantTurnId);
  });
});

describe("conversation id continuation (FE-33)", () => {
  it("stores the start-event conversation id for later turns", async () => {
    expect(await loadConversationId("sess-1")).toBeNull();
    await recordConversationId("sess-1", "conv-9");
    expect(await loadConversationId("sess-1")).toBe("conv-9");
    await recordConversationId("sess-1", "conv-9"); // idempotent
    expect(await loadConversationId("sess-1")).toBe("conv-9");
  });

  it("web-storage adapter fallback keeps working (jsdom parity)", async () => {
    setStorageAdapter(createWebStorageAdapter(window.localStorage));
    window.localStorage.clear();
    const ids = await recordTurnStart("sess-web", "x");
    expect(ids.assistantTurnId).toBeTruthy();
    window.localStorage.clear();
  });
});

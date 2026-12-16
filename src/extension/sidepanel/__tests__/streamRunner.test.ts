/**
 * Stream controller tests (FE-12) — event routing into the chat store,
 * error-policy mapping (busy modal / interrupted / abort settle), payload
 * byte budgets and the Privacy-Mode ephemeral_history ownership.
 * streamAI is mocked; the FE-04 parser itself has its own suite.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildStreamPayload,
  errorPolicyFor,
  resolveCitation,
  retryTurn,
  runTurn,
  stopStream,
} from "@/extension/sidepanel/streamRunner";
import {
  useChatStore,
  buildEphemeralHistory,
  EPHEMERAL_MAX_BYTES,
  EPHEMERAL_MAX_MESSAGES,
} from "@/shared/stores/useChatStore";
import { StreamInterruptedError } from "@/shared/services/sseStreamReader";
import type { StreamEvent } from "@/shared/types/ai";
import type { ChatTurn } from "@/shared/stores/useChatStore";

const streamAIMock = vi.fn<(payload: unknown, signal: AbortSignal, onEvent: (e: StreamEvent) => void) => Promise<void>>();

/**
 * FE-16: the pre-flight gate is mocked to PASS by default — these tests
 * exercise stream routing, not the inspector. Dedicated FE-16 tests cover
 * the gate behavior (see preflight + gate tests). Loose type: some tests
 * re-stub it with blocked/unavailable outcomes.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const preFlightScanMock = vi.fn<(...args: unknown[]) => Promise<any>>();

vi.mock("@/shared/services/preflight", () => ({
  preFlightScan: (...args: unknown[]) => preFlightScanMock(...(args as [])),
  redactedPreviewFor: vi.fn(async () => null),
  CHECK_SENSITIVE_MAX_CHARS: 150_000,
}));

vi.mock("@/shared/services/sseStreamReader", async (importOriginal) => {
  const actual = await importOriginal<object>();
  return {
    ...actual,
    streamAI: (payload: unknown, signal: AbortSignal, onEvent: (e: StreamEvent) => void) =>
      streamAIMock(payload, signal, onEvent),
  };
});

const PARAMS = {
  sessionId: "session-1",
  tabId: 7,
  prompt: "Giải thích đoạn này",
  pageUrl: "https://a.example/post",
  pageTitle: "Post",
  pageContent: "Nội dung bài viết…",
  provider: "gemini",
  model: "gemini-3.5-flash-lite",
  privacyMode: false,
};

function resetChat(): void {
  useChatStore.setState({ conversations: {}, runningStreams: {}, busyModal: null });
  streamAIMock.mockReset();
  preFlightScanMock.mockClear();
  preFlightScanMock.mockImplementation(async () => ({ kind: "pass" as const }));
}

beforeEach(resetChat);

describe("buildStreamPayload (FE-12)", () => {
  it("respects the wire budgets: prompt ≤2000 chars, title ≤500, url ≤8192", () => {
    const payload = buildStreamPayload({
      prompt: "x".repeat(3000),
      readingSessionId: "s-1",
      tabId: 1,
      pageUrl: `https://a.example/${"y".repeat(9000)}`,
      pageTitle: "t".repeat(900),
      pageContent: "content",
      conversationId: null,
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      ephemeralHistory: [],
    });
    expect(payload.user_prompt).toHaveLength(2000);
    expect(payload.page_title).toHaveLength(500);
    expect(payload.page_url).toHaveLength(8192);
    expect(payload.ephemeral_history).toBeUndefined(); // empty → omitted
  });

  it("carries conversation_id, session/tab identity and page content", () => {
    const payload = buildStreamPayload({
      prompt: "hỏi",
      readingSessionId: "s-9",
      tabId: 3,
      pageUrl: "https://a.example/p",
      pageTitle: "P",
      pageContent: "ARTICLE",
      conversationId: "conv-1",
      provider: "openai",
      model: "gpt-4o-mini",
      ephemeralHistory: [{ role: "user", content: "cũ" }],
    });
    expect(payload.conversation_id).toBe("conv-1");
    expect(payload.reading_session_id).toBe("s-9");
    expect(payload.tab_id).toBe(3);
    expect(payload.page_content).toBe("ARTICLE");
    expect(payload.ephemeral_history).toEqual([{ role: "user", content: "cũ" }]);
  });
});

describe("error policy mapping (FE-12 AC)", () => {
  it("maps every documented code; unknown codes fall to catch-all", () => {
    expect(errorPolicyFor("UPSTREAM_KEY_INVALID")).toBe("key-invalid");
    expect(errorPolicyFor("UPSTREAM_QUOTA_EXCEEDED")).toBe("quota");
    expect(errorPolicyFor("NO_ACTIVE_API_KEY")).toBe("no-key");
    expect(errorPolicyFor("UPSTREAM_AI_ERROR")).toBe("upstream");
    expect(errorPolicyFor("UPSTREAM_AI_TIMEOUT")).toBe("upstream");
    expect(errorPolicyFor("PERSISTENCE_FAILED")).toBe("not-saved");
    expect(errorPolicyFor("CONVERSATION_BUSY")).toBe("busy");
    expect(errorPolicyFor("USER_SUSPENDED")).toBe("session-purge");
    expect(errorPolicyFor("TAB_CONTEXT_MISMATCH")).toBe("tab-mismatch");
    expect(errorPolicyFor("FUTURE_BE_CODE")).toBe("catch-all");
  });
});

describe("runTurn — event routing (ADR-15 panel-level controller)", () => {
  it("streams tokens, dedups citations and finishes with nullable tokens", async () => {
    streamAIMock.mockImplementation(async (_payload, _signal, onEvent) => {
      onEvent({ type: "start", data: { conversation_id: "conv-77", message_id: "m-1" } });
      onEvent({ type: "token", data: { content: "Xin chào ", index: 0 } });
      onEvent({ type: "token", data: { content: "thế giới", index: 1 } });
      onEvent({
        type: "citation",
        data: { source_id: "p-1", text_snippet: "s", is_grounded: true, confidence: null },
      });
      onEvent({
        type: "citation",
        data: { source_id: "p-1", text_snippet: "s", is_grounded: true, confidence: null }, // dup
      });
      onEvent({
        type: "done",
        data: {
          message_id: "m-1",
          finish_reason: "stop",
          provider: "gemini",
          model: "gemini-3.5-flash-lite",
          total_tokens: 12,
          input_tokens: 8,
          output_tokens: 4,
          is_grounded: true,
          uncertainty_flag: false,
          grounding_notes: null,
        },
      });
    });

    await runTurn(PARAMS);
    const conversation = useChatStore.getState().conversations["session-1"];
    expect(conversation.conversationId).toBe("conv-77");
    const [user, assistant] = conversation.turns;
    expect(user.role).toBe("user");
    expect(assistant.text).toBe("Xin chào thế giới");
    expect(assistant.streaming).toBe(false);
    expect(assistant.citations).toHaveLength(1); // deduped
    expect(assistant.tokens?.total).toBe(12);
    expect(useChatStore.getState().runningStreams["session-1"]).toBeUndefined(); // cleared
  });

  it("finish_reason 'length' marks the incomplete notice", async () => {
    streamAIMock.mockImplementation(async (_p, _s, onEvent) => {
      onEvent({ type: "start", data: { conversation_id: "c", message_id: "m" } });
      onEvent({ type: "token", data: { content: "bị cắt", index: 0 } });
      onEvent({
        type: "done",
        data: {
          message_id: "m",
          finish_reason: "length",
          provider: "gemini",
          model: "gemini-3.5-flash-lite",
          total_tokens: null,
          input_tokens: null,
          output_tokens: null,
          is_grounded: false,
          uncertainty_flag: true,
          grounding_notes: "truncated",
        },
      });
    });

    await runTurn(PARAMS);
    const assistant = useChatStore.getState().conversations["session-1"].turns[1];
    expect(assistant.incomplete).toBe(true);
    expect(assistant.uncertaintyFlag).toBe(true);
    expect(assistant.text).toBe("bị cắt"); // kept
  });

  it("event:error → failTurn keeps the partial text; 409 busy opens the modal", async () => {
    streamAIMock.mockImplementation(async (_p, _s, onEvent) => {
      onEvent({ type: "start", data: { conversation_id: "c", message_id: "m" } });
      onEvent({ type: "token", data: { content: "một phần", index: 0 } });
      onEvent({ type: "error", data: { code: "CONVERSATION_BUSY", detail: "streaming elsewhere" } });
    });

    await runTurn(PARAMS);
    const state = useChatStore.getState();
    const assistant = state.conversations["session-1"].turns[1];
    expect(assistant.text).toBe("một phần"); // NEVER discarded
    expect(assistant.error?.code).toBe("CONVERSATION_BUSY");
    expect(state.busyModal?.sessionId).toBe("session-1");
  });

  /**
   * Owner report 14/12: chatting into a thread that belongs to ANOTHER page
   * surfaced the raw BE banner ("Page URL does not match the conversation")
   * with no guidance. The tab-mismatch policy rewrites the banner into an
   * actionable Vietnamese message, DETACHES the foreign conversation (the
   * next send starts a fresh one on this page) and notifies the panel
   * (header cleanup + toast). The reader's prompt stays visible.
   */
  it("event:error TAB_CONTEXT_MISMATCH → friendly banner, thread detached, panel notified", async () => {
    const onTabMismatch = vi.fn<(conversationId: string | null) => void>();
    streamAIMock.mockImplementation(async (_p, _s, onEvent) => {
      onEvent({ type: "start", data: { conversation_id: "conv-other-page", message_id: "m" } });
      onEvent({
        type: "error",
        data: { code: "TAB_CONTEXT_MISMATCH", detail: "Page URL does not match the conversation" },
      });
    });

    await runTurn({ ...PARAMS, onTabMismatch });

    const conversation = useChatStore.getState().conversations["session-1"];
    const assistant = conversation.turns[1];
    expect(assistant.error?.code).toBe("TAB_CONTEXT_MISMATCH");
    // NOT the raw BE detail — the reader gets an instruction instead.
    expect(assistant.error?.detail).toBe(
      "Hội thoại này thuộc về một trang khác — hãy bắt đầu hội thoại mới trên trang này.",
    );
    // Detached → the NEXT send starts a FRESH conversation on this page…
    expect(conversation.conversationId).toBeNull();
    // …while the prompt + explanation stay visible for context.
    expect(conversation.turns).toHaveLength(2);
    // The panel detaches its header thread + shows the guiding toast.
    expect(onTabMismatch).toHaveBeenCalledWith("conv-other-page");
  });

  it("silent disconnect → interrupted badge + Retry (partial kept)", async () => {
    streamAIMock.mockRejectedValue(new StreamInterruptedError("eof"));
    await runTurn(PARAMS);
    const assistant = useChatStore.getState().conversations["session-1"].turns[1];
    expect(assistant.interrupted).toBe(true);
    expect(assistant.streaming).toBe(false);
  });

  it("explicit Stop settles the turn quietly (partial kept, no badge)", async () => {
    let capturedSignal: AbortSignal | null = null;
    streamAIMock.mockImplementation(async (_p, signal) => {
      capturedSignal = signal;
      // Simulate the user pressing Stop while the stream is in-flight.
      stopStream("session-1");
      throw new DOMException("Aborted", "AbortError");
    });
    await runTurn(PARAMS);
    expect((capturedSignal as AbortSignal | null)?.aborted).toBe(true);
    const assistant = useChatStore.getState().conversations["session-1"].turns[1];
    expect(assistant.interrupted).toBeUndefined();
    expect(assistant.error).toBeUndefined();
    expect(assistant.streaming).toBe(false);
  });

  it("Privacy Mode attaches the client-owned ephemeral_history (≤10/16KB)", async () => {
    // Seed 12 prior turns — the oldest 2 must trim away.
    const seeded = Array.from({ length: 12 }, (_, i) => ({
      id: `t${i}`,
      role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
      text: `turn ${i}`,
      createdAt: "2026-12-08T00:00:00Z",
      streaming: false,
      citations: [],
    }));
    useChatStore.setState({
      conversations: { "session-1": { conversationId: null, turns: seeded } },
    });

    streamAIMock.mockImplementation(async () => undefined);
    await runTurn({ ...PARAMS, privacyMode: true });

    const payload = streamAIMock.mock.calls[0][0] as { ephemeral_history?: unknown[] };
    expect(payload.ephemeral_history).toHaveLength(EPHEMERAL_MAX_MESSAGES);
    expect(payload.ephemeral_history?.[0]).toEqual({ role: "user", content: "turn 2" });
    // The NEW user+assistant turns are ephemeral — never persisted.
    const turns = useChatStore.getState().conversations["session-1"].turns;
    expect(turns[turns.length - 1].ephemeral).toBe(true);
    expect(turns[turns.length - 2].ephemeral).toBe(true);
  });

  it("F11-C5 regression: an ephemeral start never adopts conversationId — the next public turn starts fresh (no 404 CONVERSATION_NOT_FOUND)", async () => {
    const payloads: Array<Record<string, unknown>> = [];
    streamAIMock.mockImplementation(async (payload, _signal, onEvent) => {
      payloads.push(payload as Record<string, unknown>);
      onEvent({
        type: "start",
        data: { conversation_id: payloads.length === 1 ? "ephemeral-1" : "public-1", message_id: "m-1" },
      });
      onEvent({ type: "token", data: { content: "ok", index: 0 } });
    });

    // Turn 1 — Privacy Mode ON: the server cid is ephemeral and NEVER persisted,
    // so the store must not adopt it.
    await runTurn({ ...PARAMS, privacyMode: true });
    expect(useChatStore.getState().getConversation("session-1").conversationId).toBeNull();

    // Turn 2 — Privacy OFF on the same session: must NOT reference the
    // never-persisted ephemeral conversation (BE owned() check → 404).
    await runTurn({ ...PARAMS, privacyMode: false });
    expect(payloads[1]?.conversation_id ?? undefined).toBeUndefined(); // no ephemeral cid leak (null/undefined both fine on the wire)
    expect(payloads[1]?.ephemeral_history ?? undefined).toBeUndefined(); // public turn — no ephemeral context

    // Turn 3 — public resumption still works: adopt the persisted conversation.
    await runTurn({ ...PARAMS, privacyMode: false });
    expect(payloads[2]?.conversation_id).toBe("public-1");
  });
});

describe("ephemeral_history budget (contract §2.4)", () => {
  it("trims oldest-first past 16 KB serialized", () => {
    const big = "x".repeat(4000); // ~4 KB each → 10 messages ≈ 40 KB
    const turns = Array.from({ length: 5 }, (_, i) => ({
      id: `t${i}`,
      role: "user" as const,
      text: big,
      createdAt: "2026-12-08T00:00:00Z",
      streaming: false,
      citations: [],
    }));
    const history = buildEphemeralHistory(turns);
    expect(history.length).toBeLessThan(5);
    expect(
      new TextEncoder().encode(JSON.stringify(history)).length,
    ).toBeLessThanOrEqual(EPHEMERAL_MAX_BYTES);
    // Newest turn survives the trim.
    expect(history[history.length - 1].content).toBe(big);
  });
});

describe("resolveCitation (FE-12 fallback AC)", () => {
  it("resolves found:false when the tab is dead (sendToTab throws)", async () => {
    const result = await resolveCitation(999, "p-1", "snippet");
    expect(result.found).toBe(false);
  });
});

/**
 * F04-C7 (validation 14/12): the composer consumes the draft ONLY when the
 * turn really starts streaming. A blocked turn (master off, preflight,
 * 422 handshake) must resolve false so the draft survives for editing.
 */
describe("runTurn return contract (F04-C7)", () => {
  it("resolves true when the stream start event arrives", async () => {
    streamAIMock.mockImplementation(async (_payload, _signal, onEvent) => {
      onEvent({ type: "start", data: { conversation_id: "c-f04c7" } } as StreamEvent);
      onEvent({ type: "done", data: {} } as unknown as StreamEvent);
    });
    await expect(runTurn({ ...PARAMS })).resolves.toBe(true);
    expect(streamAIMock).toHaveBeenCalledTimes(1);
  });

  it("resolves false when the handshake fails (BE 422 VALIDATION_ERROR) — draft survives", async () => {
    const { ApiError } = await import("@/shared/services/apiClient");
    streamAIMock.mockImplementation(async () => {
      throw new ApiError(422, {
        detail: "Request validation failed",
        code: "VALIDATION_ERROR",
        field: "user_prompt",
      });
    });
    await expect(runTurn({ ...PARAMS })).resolves.toBe(false);
  });

  it("resolves false when the pre-flight gate blocks — nothing sent", async () => {
    preFlightScanMock.mockImplementation(async () => ({
      kind: "client-blocked" as const,
      matches: [],
      hasEditableMatch: false,
    }));
    await expect(runTurn({ ...PARAMS })).resolves.toBe(false);
    expect(streamAIMock).not.toHaveBeenCalled();
  });
});

describe("runTurn while an answer streams (G1)", () => {
  it("onStarted fires once at the start event, long before the stream ends", async () => {
    const onStarted = vi.fn();
    let release!: () => void;
    streamAIMock.mockImplementation(async (_payload, _signal, onEvent) => {
      onEvent({ type: "start", data: { conversation_id: "c-g1" } } as StreamEvent);
      onEvent({ type: "start", data: { conversation_id: "c-g1" } } as StreamEvent);
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    const pending = runTurn({ ...PARAMS, onStarted });
    await vi.waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));
    release();
    await expect(pending).resolves.toBe(true);
    expect(onStarted).toHaveBeenCalledTimes(1);
  });

  it("a second send for the same session is refused while the first streams", async () => {
    let release!: () => void;
    streamAIMock.mockImplementation(async (_payload, _signal, onEvent) => {
      onEvent({ type: "start", data: { conversation_id: "c-g1" } } as StreamEvent);
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    const first = runTurn({ ...PARAMS });
    await vi.waitFor(() => expect(streamAIMock).toHaveBeenCalledTimes(1));
    await expect(runTurn({ ...PARAMS, prompt: "gửi trùng" })).resolves.toBe(false);
    expect(streamAIMock).toHaveBeenCalledTimes(1);
    const turns = useChatStore.getState().conversations["session-1"].turns;
    expect(turns.filter((turn) => turn.role === "user")).toHaveLength(1);
    release();
    await first;
  });
});

describe("retryTurn (L9)", () => {
  const turn = (id: string, role: "user" | "assistant", text: string): ChatTurn => ({
    id,
    role,
    text,
    createdAt: "2026-12-08T00:00:00Z",
    streaming: false,
    citations: [],
  });
  const { prompt: _prompt, ...retryParams } = PARAMS;
  void _prompt;

  it("retrying the latest question re-sends it WITHOUT a duplicate question bubble", async () => {
    const question = turn("q-1", "user", "Câu hỏi gốc");
    useChatStore.setState({
      conversations: {
        "session-1": { conversationId: "c-1", turns: [question, turn("a-1", "assistant", "")] },
      },
    });
    streamAIMock.mockImplementation(async () => undefined);
    await retryTurn(retryParams, question);

    const payload = streamAIMock.mock.calls[0][0] as { user_prompt?: string };
    expect(payload.user_prompt).toBe("Câu hỏi gốc");
    const turns = useChatStore.getState().conversations["session-1"].turns;
    expect(turns.map((t) => t.role)).toEqual(["user", "assistant", "assistant"]);
  });

  it("retrying an OLDER question sends THAT question and repeats it above the new answer", async () => {
    const old = turn("q-1", "user", "Câu hỏi cũ");
    useChatStore.setState({
      conversations: {
        "session-1": {
          conversationId: "c-1",
          turns: [old, turn("a-1", "assistant", ""), turn("q-2", "user", "Câu mới"), turn("a-2", "assistant", "ok")],
        },
      },
    });
    streamAIMock.mockImplementation(async () => undefined);
    await retryTurn(retryParams, old);

    const payload = streamAIMock.mock.calls[0][0] as { user_prompt?: string };
    expect(payload.user_prompt).toBe("Câu hỏi cũ");
    const turns = useChatStore.getState().conversations["session-1"].turns;
    expect(turns.slice(-2).map((t) => [t.role, t.text])).toEqual([
      ["user", "Câu hỏi cũ"],
      ["assistant", ""],
    ]);
  });

  it("Privacy Mode: the retried question is the prompt, never also history", async () => {
    const question = turn("q-2", "user", "Câu hỏi riêng tư");
    useChatStore.setState({
      conversations: {
        "session-1": {
          conversationId: null,
          turns: [turn("q-1", "user", "trước đó"), turn("a-1", "assistant", "đáp"), question, turn("a-2", "assistant", "")],
        },
      },
    });
    streamAIMock.mockImplementation(async () => undefined);
    await retryTurn({ ...retryParams, privacyMode: true }, question);

    const payload = streamAIMock.mock.calls[0][0] as { ephemeral_history?: Array<{ content: string }> };
    expect(payload.ephemeral_history?.map((m) => m.content)).toEqual(["trước đó", "đáp"]);
  });
});

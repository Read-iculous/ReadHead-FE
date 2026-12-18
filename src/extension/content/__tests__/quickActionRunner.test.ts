/**
 * FE-33 — quickActionRunner: gates, payload shape, turn recording and the
 * toast contract for in-page quick actions (Spec v2 §3.3).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  abortQuickActions,
  createQuickActionRunner,
  toastErrorFor,
} from "@/extension/content/quickActionRunner";
import type { QuickActionToastController } from "@/extension/content/QuickActionToast";
import type { QuizToastController, QuizToastState } from "@/extension/content/QuizToast";
import { setStorageAdapter, type KvStorage } from "@/shared/services/storageAdapter";
import { STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { CHAT_KEY_PREFIX, type ChatConversation } from "@/shared/stores/useChatStore";
import type { StreamEvent } from "@/shared/types/ai";

const generateQuizMock = vi.fn();
vi.mock("@/shared/services/quizGeneration", () => ({
  generateQuiz: (...args: unknown[]) => generateQuizMock(...args),
}));

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

const streamAIMock = vi.fn<(payload: unknown, signal: AbortSignal, onEvent: (event: StreamEvent) => void) => Promise<void>>();
let pendingEmit: ((emit: (event: StreamEvent) => void) => void) | null = null;
vi.mock("@/shared/services/sseStreamReader", () => ({
  streamAI: (payload: unknown, signal: AbortSignal, onEvent: (event: StreamEvent) => void) =>
    streamAIMock(payload, signal, onEvent),
  StreamInterruptedError: class extends Error {},
}));

const preFlightScanMock = vi.fn();
vi.mock("@/shared/services/preflight", () => ({
  preFlightScan: (...args: unknown[]) => preFlightScanMock(...args),
}));

const currentIdentityMock = vi.fn();
vi.mock("@/shared/services/identity", () => ({
  currentIdentity: () => currentIdentityMock(),
}));

const getMasterEnabledMock = vi.fn();
vi.mock("@/shared/services/masterSwitch", () => ({
  getMasterEnabled: () => getMasterEnabledMock(),
}));

const tabSessionIdMock = vi.fn();
vi.mock("@/shared/services/tabSession", () => ({
  getOrCreateTabSessionId: (...args: unknown[]) => tabSessionIdMock(...args),
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const SETTINGS = {
  default_provider: "openai",
  default_model: "gpt-4o-mini",
  target_language: "en",
  blacklisted_domains: [],
  privacy_mode_enabled: false,
};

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

function fakeToast(): QuickActionToastController & { states: Array<Record<string, unknown>> } {
  const states: Array<Record<string, unknown>> = [];
  let generation = 0;
  let live = 0;
  return {
    states,
    begin(state) {
      generation += 1;
      live = generation;
      states.push({ ...state, _gen: live });
      return live;
    },
    update(token, state) {
      if (token !== live) return; // generation guard
      states.push({ ...state, _gen: token });
    },
    dismiss() {
      live = -1;
    },
    isVisible: () => live > 0,
  };
}

function fakeQuizToast(): QuizToastController & { shown: QuizToastState[] } {
  const shown: QuizToastState[] = [];
  let open = false;
  return {
    shown,
    show(state) {
      shown.push(state);
      open = true;
    },
    dismiss() {
      open = false;
    },
    isOpen: () => open,
  };
}

function makeDeps(over: Partial<Parameters<typeof createQuickActionRunner>[0]> = {}) {
  const toast = fakeToast();
  const quizToast = fakeQuizToast();
  return {
    toast,
    quizToast,
    deps: {
      resolveTabId: vi.fn().mockResolvedValue(4242),
      getPageContent: vi.fn().mockReturnValue(null),
      toast,
      quizToast,
      notifyOffline: vi.fn(),
      openSidePanel: vi.fn().mockResolvedValue(undefined),
      purgeSession: vi.fn(),
      ...over,
    } as Parameters<typeof createQuickActionRunner>[0],
    toastRef: toast,
    quizToastRef: quizToast,
  };
}

async function readConversation(sessionId: string): Promise<ChatConversation | null> {
  const { getStorageAdapter } = await import("@/shared/services/storageAdapter");
  return getStorageAdapter().get<ChatConversation>(`${CHAT_KEY_PREFIX}${sessionId}`);
}

beforeEach(async () => {
  vi.clearAllMocks();
  setStorageAdapter(mapAdapter());
  getMasterEnabledMock.mockResolvedValue(true);
  currentIdentityMock.mockResolvedValue({ userId: "u-1" });
  tabSessionIdMock.mockResolvedValue("5d3f2a10-7b6c-4e2e-9c2f-3f5a6b7c8d99");
  preFlightScanMock.mockResolvedValue({ kind: "pass" });
  generateQuizMock.mockResolvedValue({ ok: false, kind: "offline" });
  const { getStorageAdapter } = await import("@/shared/services/storageAdapter");
  void getStorageAdapter().set(STORAGE_KEYS.settings, SETTINGS);
  // jsdom is "online" by default; each offline test overrides explicitly.
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
});

// ---------------------------------------------------------------------------
// Gates
// ---------------------------------------------------------------------------

describe("quick-action gates (FE-33)", () => {
  it("offline → the FE-17 notice, NO toast and NO stream (Spec §3.3)", async () => {
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    const { deps, toastRef } = makeDeps();
    const run = createQuickActionRunner(deps);

    await run("explain", "đoạn văn");

    expect(deps.notifyOffline).toHaveBeenCalledTimes(1);
    expect(toastRef.states).toHaveLength(0);
    expect(streamAIMock).not.toHaveBeenCalled();
  });

  it("unauthenticated → the panel owns the login view (no toast, no stream)", async () => {
    currentIdentityMock.mockResolvedValue(null);
    const { deps, toastRef } = makeDeps();
    const run = createQuickActionRunner(deps);

    await run("explain", "đoạn văn");

    expect(deps.openSidePanel).toHaveBeenCalledTimes(1);
    expect(toastRef.states).toHaveLength(0);
    expect(streamAIMock).not.toHaveBeenCalled();
  });

  it("master switch OFF → silent no-op", async () => {
    getMasterEnabledMock.mockResolvedValue(false);
    const { deps, toastRef } = makeDeps();
    const run = createQuickActionRunner(deps);

    await run("explain", "đoạn văn");
    expect(toastRef.states).toHaveLength(0);
    expect(streamAIMock).not.toHaveBeenCalled();
  });

  it("summarize without an extraction snapshot → reason toast, never blank, no stream", async () => {
    const { deps, toastRef } = makeDeps();
    const run = createQuickActionRunner(deps);

    await run("summarize", "");

    expect(streamAIMock).not.toHaveBeenCalled();
    expect(toastRef.states).toHaveLength(1);
    expect(toastRef.states[0].status).toBe("error");
    expect(String(toastRef.states[0].errorDetail)).toContain("trích xuất");
  });
});

// ---------------------------------------------------------------------------
// Happy path + recording
// ---------------------------------------------------------------------------

describe("quick-action streaming + session-chat recording", () => {
  it("explain streams to done, records user+assistant turns with the done meta", async () => {
    const { deps, toastRef } = makeDeps();
    const run = createQuickActionRunner(deps);

    streamAIMock.mockImplementation((_payload, _signal, onEvent) => {
      onEvent({ type: "start", data: { conversation_id: "conv-1", message_id: "m0" } });
      onEvent({ type: "token", data: { content: "Kiến trúc này ", index: 0 } });
      onEvent({ type: "token", data: { content: "gồm hai tầng.", index: 1 } });
      onEvent({ type: "citation", data: { source_id: "p-1", text_snippet: "s", is_grounded: true, confidence: null } });
      onEvent({
        type: "done",
        data: {
          message_id: "msg-1",
          finish_reason: "stop",
          provider: "openai",
          model: "gpt-4o-mini",
          total_tokens: 42,
          input_tokens: 30,
          output_tokens: 12,
          is_grounded: true,
          uncertainty_flag: false,
          grounding_notes: null,
        },
      });
      return Promise.resolve();
    });

    await run("explain", "đoạn văn cần giải thích");

    // Payload: quick-action task + selection + shared session id.
    const payload = streamAIMock.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.task).toBe("explain");
    expect(payload.selected_text).toBe("đoạn văn cần giải thích");
    expect(payload.reading_session_id).toBe("5d3f2a10-7b6c-4e2e-9c2f-3f5a6b7c8d99");
    expect(payload.conversation_id).toBeNull();

    // Toast: streaming → done with the full text + feedback target.
    const statuses = toastRef.states.map((state) => state.status);
    expect(statuses[0]).toBe("streaming");
    expect(statuses.at(-1)).toBe("done");
    expect(toastRef.states.at(-1)!.text).toBe("Kiến trúc này gồm hai tầng.");
    expect(toastRef.states.at(-1)!.messageId).toBe("msg-1");

    // Session chat: user turn + assistant turn persisted, conversation id adopted.
    const record = await readConversation("5d3f2a10-7b6c-4e2e-9c2f-3f5a6b7c8d99");
    expect(record).not.toBeNull();
    expect(record!.conversationId).toBe("conv-1");
    expect(record!.turns).toHaveLength(2);
    expect(record!.turns[0].role).toBe("user");
    expect(record!.turns[0].text).toContain("Giải thích");
    const assistant = record!.turns[1];
    expect(assistant.text).toBe("Kiến trúc này gồm hai tầng.");
    expect(assistant.messageId).toBe("msg-1");
    expect(assistant.citations).toHaveLength(1);
    expect(assistant.streaming).toBe(false);
  });

  it("summarize sends the page content and no selection", async () => {
    const { deps } = makeDeps({
      getPageContent: vi.fn().mockReturnValue("Bài viết dài ".repeat(50)),
    });
    const run = createQuickActionRunner(deps);
    streamAIMock.mockResolvedValue(undefined);

    await run("summarize", "");

    const payload = streamAIMock.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.task).toBe("summarize");
    expect(payload.page_content).toBeTruthy();
    expect(payload.selected_text).toBeUndefined();
  });

  it("summarize WITH a live selection scopes the summary to the passage (owner bug 15/12)", async () => {
    const { deps } = makeDeps({
      getPageContent: vi.fn().mockReturnValue("Bài viết dài ".repeat(50)),
    });
    const run = createQuickActionRunner(deps);
    streamAIMock.mockResolvedValue(undefined);

    await run("summarize", "Đoạn được bôi đen cần tóm tắt.");

    const payload = streamAIMock.mock.calls[0][0] as Record<string, unknown>;
    // The BE fences selected_text as the sole source when page_content is
    // absent — the model summarizes the passage, NOT the whole page.
    expect(payload.task).toBe("summarize");
    expect(payload.page_content).toBeUndefined();
    expect(payload.selected_text).toBe("Đoạn được bôi đen cần tóm tắt.");
  });

  it("translate carries the settings target language", async () => {
    const { deps } = makeDeps();
    const run = createQuickActionRunner(deps);
    streamAIMock.mockResolvedValue(undefined);

    await run("translate", "hello world");

    const payload = streamAIMock.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.task).toBe("translate");
    expect(payload.target_language).toBe("en");
    expect(payload.selected_text).toBe("hello world");
  });

  it("start event remembers the URL→conversation mapping (FE-35 resumption)", async () => {
    const { deps } = makeDeps();
    const run = createQuickActionRunner(deps);
    streamAIMock.mockImplementation((_payload, _signal, onEvent) => {
      onEvent({ type: "start", data: { conversation_id: "conv-77", message_id: "m0" } });
      onEvent({
        type: "done",
        data: {
          message_id: "msg-7",
          finish_reason: "stop",
          provider: "openai",
          model: "gpt-4o-mini",
          total_tokens: 1,
          input_tokens: 1,
          output_tokens: 1,
          is_grounded: false,
          uncertainty_flag: false,
          grounding_notes: null,
        },
      });
      return Promise.resolve();
    });

    await run("explain", "đoạn văn");

    const { getStorageAdapter: getAdapter } = await import("@/shared/services/storageAdapter");
    await vi.waitFor(async () => {
      const index = await getAdapter().get<{ entries: Record<string, { conversationId: string }> }>(
        "readhead.convindex.u-1",
      );
      expect(index?.entries[location.href]?.conversationId).toBe("conv-77");
    });
  });

  it("closing the toast mid-stream does NOT cancel the recording (background-tab rule)", async () => {
    const { deps, toastRef } = makeDeps();
    const run = createQuickActionRunner(deps);

    streamAIMock.mockImplementation(() => new Promise<void>((resolve) => {
      // Resolves only when the test emits the terminal events below.
      pendingEmit = (emit) => {
        emit({ type: "token", data: { content: "một phần", index: 0 } });
        emit({
          type: "done",
          data: {
            message_id: "msg-2",
            finish_reason: "stop",
            provider: "openai",
            model: "gpt-4o-mini",
            total_tokens: 3,
            input_tokens: 2,
            output_tokens: 1,
            is_grounded: false,
            uncertainty_flag: false,
            grounding_notes: null,
          },
        });
        resolve();
      };
    }));

    const pending = run("explain", "đoạn");
    // The runner awaits several async gates before the toast opens.
    await vi.waitFor(() => expect(toastRef.states.length).toBe(1));
    const gen = toastRef.states[0]._gen as number;
    toastRef.dismiss(); // user closes the toast mid-stream
    pendingEmit!((event) => (streamAIMock.mock.calls[0][2] as (event: StreamEvent) => void)(event));
    await pending;

    // No toast updates after dismissal (stale generation)…
    expect(toastRef.states.every((state) => (state._gen as number) === gen)).toBe(true);
    expect(toastRef.states).toHaveLength(1);
    // …but the turn still landed in the session chat.
    const record = await readConversation("5d3f2a10-7b6c-4e2e-9c2f-3f5a6b7c8d99");
    expect(record!.turns[1].text).toBe("một phần");
    expect(record!.turns[1].messageId).toBe("msg-2");
  });
});

// ---------------------------------------------------------------------------
// Error paths
// ---------------------------------------------------------------------------

describe("quick-action error paths", () => {
  it("pre-flight sensitive block → reason toast, nothing streamed, nothing recorded", async () => {
    preFlightScanMock.mockResolvedValue({
      kind: "client-blocked",
      matches: [],
      hasEditableMatch: false,
    });
    const { deps, toastRef } = makeDeps();
    const run = createQuickActionRunner(deps);

    await run("explain", "key của tôi là sk-abcdefghijklmnopqrstuvwx");

    expect(streamAIMock).not.toHaveBeenCalled();
    expect(toastRef.states).toHaveLength(1);
    expect(toastRef.states[0].status).toBe("error");
    const record = await readConversation("5d3f2a10-7b6c-4e2e-9c2f-3f5a6b7c8d99");
    expect(record).toBeNull();
  });

  it("pre-flight unavailable → fail-closed with the reason toast (D3)", async () => {
    preFlightScanMock.mockResolvedValue({ kind: "unavailable", detail: "down" });
    const { deps, toastRef } = makeDeps();
    const run = createQuickActionRunner(deps);

    await run("explain", "văn bản bình thường");
    expect(streamAIMock).not.toHaveBeenCalled();
    expect(toastRef.states[0].status).toBe("error");
  });

  it("SSE error frame → partial text kept, error recorded, toast shows it", async () => {
    const { deps, toastRef } = makeDeps();
    const run = createQuickActionRunner(deps);
    streamAIMock.mockImplementation((_payload, _signal, onEvent) => {
      onEvent({ type: "token", data: { content: "Phần đầu", index: 0 } });
      onEvent({ type: "error", data: { code: "UPSTREAM_AI_ERROR", detail: "Upstream lỗi" } });
      return Promise.resolve();
    });

    await run("explain", "đoạn");

    expect(toastRef.states.at(-1)!.status).toBe("error");
    expect(toastRef.states.at(-1)!.text).toBe("Phần đầu");
    const record = await readConversation("5d3f2a10-7b6c-4e2e-9c2f-3f5a6b7c8d99");
    expect(record!.turns[1].error).toEqual({ code: "UPSTREAM_AI_ERROR", detail: "Upstream lỗi" });
    expect(record!.turns[1].text).toBe("Phần đầu");
  });

  it("session-revoked codes trigger the purge protocol mirror (VAL-07 parity)", async () => {
    const { deps } = makeDeps();
    const run = createQuickActionRunner(deps);
    streamAIMock.mockImplementation((_payload, _signal, onEvent) => {
      onEvent({ type: "error", data: { code: "USER_SUSPENDED", detail: "bị khóa" } });
      return Promise.resolve();
    });

    await run("explain", "đoạn");
    expect(deps.purgeSession).toHaveBeenCalledWith("unauthorized");
  });

  it("L4: a session-revoked stream error settles the toast (never an endless spinner)", async () => {
    const { deps, toastRef } = makeDeps();
    const run = createQuickActionRunner(deps);
    streamAIMock.mockImplementation((_payload, _signal, onEvent) => {
      onEvent({ type: "error", data: { code: "USER_SUSPENDED", detail: "bị khóa" } });
      return Promise.resolve();
    });

    await run("explain", "đoạn");

    const last = toastRef.states.at(-1)!;
    expect(last.status).toBe("error");
    expect(last.errorDetail).toMatch(/khóa/);
  });

  it("L4: a 401 at the handshake settles the toast with the sign-in hint", async () => {
    const { deps, toastRef } = makeDeps();
    const run = createQuickActionRunner(deps);
    const { ApiError } = await import("@/shared/services/apiClient");
    streamAIMock.mockRejectedValue(
      new ApiError(401, { code: "UNAUTHORIZED", detail: "User-ID access is disabled" }),
    );

    await run("explain", "đoạn");

    expect(deps.purgeSession).toHaveBeenCalledWith("unauthorized");
    const last = toastRef.states.at(-1)!;
    expect(last.status).toBe("error");
    expect(last.errorDetail).toMatch(/đăng nhập/);
  });

  it("L5: abortQuickActions cancels a running stream; partial text settles", async () => {
    const { deps, toastRef } = makeDeps();
    const run = createQuickActionRunner(deps);
    let seenSignal: AbortSignal | null = null;
    streamAIMock.mockImplementation((_payload, signal: AbortSignal, onEvent) => {
      seenSignal = signal;
      onEvent({ type: "token", data: { content: "Phần đầu", index: 0 } });
      return new Promise<void>((_resolve, reject) => {
        signal.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      });
    });

    const pending = run("explain", "đoạn");
    await vi.waitFor(() => expect(seenSignal).not.toBeNull());
    expect(seenSignal!.aborted).toBe(false);

    abortQuickActions();
    await pending;

    expect(seenSignal!.aborted).toBe(true);
    const last = toastRef.states.at(-1)!;
    expect(last.status).toBe("done");
    expect(last.text).toBe("Phần đầu");
    const record = await readConversation("5d3f2a10-7b6c-4e2e-9c2f-3f5a6b7c8d99");
    expect(record!.turns[1].text).toBe("Phần đầu");
  });

  it("G3: NO_ACTIVE_API_KEY shows reader copy + the open-settings action", async () => {
    const { deps, toastRef } = makeDeps();
    const run = createQuickActionRunner(deps);
    const { ApiError } = await import("@/shared/services/apiClient");
    streamAIMock.mockRejectedValue(
      new ApiError(400, {
        code: "NO_ACTIVE_API_KEY",
        detail: "Configure an active key for the selected provider",
      }),
    );

    await run("explain", "đoạn");

    const last = toastRef.states.at(-1)!;
    expect(last.status).toBe("error");
    expect(last.errorDetail).not.toMatch(/Configure an active key/);
    expect(last.errorDetail).toMatch(/API key/);
    expect(last.errorAction).toBe("open-settings");
  });

  it("G3: toastErrorFor maps key/quota codes and keeps unmapped details", () => {
    expect(toastErrorFor("UPSTREAM_KEY_INVALID", "bad key").errorAction).toBe("open-settings");
    expect(toastErrorFor("UPSTREAM_QUOTA_EXCEEDED", "quota").errorAction).toBe("open-settings");
    expect(toastErrorFor("TAB_CONTEXT_MISMATCH", "Page URL does not match").errorDetail).not.toMatch(
      /Page URL/,
    );
    expect(toastErrorFor("CONVERSATION_BUSY", "Đang có turn khác")).toEqual({
      errorDetail: "Đang có turn khác",
      errorAction: null,
    });
    expect(toastErrorFor("SOMETHING", null).errorDetail).toBe("SOMETHING");
  });

  it("B6: toastErrorFor explains a rate limit instead of the raw backend text", () => {
    const mapped = toastErrorFor("RATE_LIMIT_EXCEEDED", "Too many requests");
    expect(mapped.errorDetail).not.toMatch(/Too many requests/);
    expect(mapped.errorDetail).toMatch(/quá nhanh|too fast/);
    expect(mapped.errorAction).toBeNull();
  });

  it("L1: the session is resolved for THIS page of the tab", async () => {
    const { deps } = makeDeps();
    const run = createQuickActionRunner(deps);
    streamAIMock.mockResolvedValue(undefined);

    await run("explain", "đoạn");
    expect(tabSessionIdMock).toHaveBeenCalledWith(expect.anything(), 4242, location.href);
  });

  it("TAB_CONTEXT_MISMATCH detaches the stale conversation so the next action starts fresh", async () => {
    const { deps } = makeDeps();
    const run = createQuickActionRunner(deps);
    const sessionId = "5d3f2a10-7b6c-4e2e-9c2f-3f5a6b7c8d99";
    const { getStorageAdapter } = await import("@/shared/services/storageAdapter");
    await getStorageAdapter().set(`${CHAT_KEY_PREFIX}${sessionId}`, {
      conversationId: "conv-other-page",
      turns: [],
    });
    streamAIMock.mockImplementationOnce((_payload, _signal, onEvent) => {
      onEvent({
        type: "error",
        data: { code: "TAB_CONTEXT_MISMATCH", detail: "Page URL does not match the conversation" },
      });
      return Promise.resolve();
    });

    await run("explain", "đoạn");
    await vi.waitFor(async () => {
      expect((await readConversation(sessionId))!.conversationId).toBeNull();
    });
    // The failed turn stays for context.
    expect((await readConversation(sessionId))!.turns[1].error?.code).toBe("TAB_CONTEXT_MISMATCH");

    streamAIMock.mockResolvedValueOnce(undefined);
    await run("explain", "đoạn");
    const payload = streamAIMock.mock.calls[1][0] as { conversation_id?: string | null };
    expect(payload.conversation_id ?? null).toBeNull();
  });

  it("handshake ApiError → error recorded + toast", async () => {
    const { deps, toastRef } = makeDeps();
    const run = createQuickActionRunner(deps);
    const { ApiError } = await import("@/shared/services/apiClient");
    streamAIMock.mockRejectedValue(
      new ApiError(409, { code: "CONVERSATION_BUSY", detail: "Đang có turn khác" }),
    );

    await run("explain", "đoạn");

    expect(toastRef.states.at(-1)!.status).toBe("error");
    const record = await readConversation("5d3f2a10-7b6c-4e2e-9c2f-3f5a6b7c8d99");
    expect(record!.turns[1].error).toEqual({ code: "CONVERSATION_BUSY", detail: "Đang có turn khác" });
  });

  it("Privacy Mode → ephemeral display only, NOTHING persisted (contract §2.4)", async () => {
    const adapter = mapAdapter();
    adapter.set(STORAGE_KEYS.settings, { ...SETTINGS, privacy_mode_enabled: true });
    setStorageAdapter(adapter);
    const { deps } = makeDeps();
    const run = createQuickActionRunner(deps);
    streamAIMock.mockImplementation((_payload, _signal, onEvent) => {
      onEvent({ type: "token", data: { content: "riêng tư", index: 0 } });
      onEvent({
        type: "done",
        data: {
          message_id: "msg-3",
          finish_reason: "stop",
          provider: "openai",
          model: "gpt-4o-mini",
          total_tokens: 1,
          input_tokens: 1,
          output_tokens: 1,
          is_grounded: false,
          uncertainty_flag: false,
          grounding_notes: null,
        },
      });
      return Promise.resolve();
    });

    await run("explain", "đoạn");

    const record = await readConversation("5d3f2a10-7b6c-4e2e-9c2f-3f5a6b7c8d99");
    expect(record).toBeNull();
    // Privacy Mode never continues a stored conversation either.
    expect((streamAIMock.mock.calls[0][0] as Record<string, unknown>).conversation_id).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// FE-36: "Quiz" quick action — gen from the selection
// ---------------------------------------------------------------------------

describe("FE-36 quiz quick action", () => {
  it("selection ≥ 20 từ → generate + quiz toast + client-side card turn", async () => {
    generateQuizMock.mockResolvedValue({
      ok: true,
      quizId: "qz-1",
      questions: [
        { question_id: 1, question_text: "Q1", options: ["a", "b"] },
      ],
    });
    const { deps, quizToastRef } = makeDeps();
    const run = createQuickActionRunner(deps);

    await run("quiz", "một hai ba bốn năm sáu bảy tám chín mười " + "từ ".repeat(12));

    expect(generateQuizMock).toHaveBeenCalledWith(
      expect.objectContaining({
        pageUrl: location.href,
        pageText: expect.stringContaining("một hai ba"),
        minWords: 20,
      }),
    );
    expect(quizToastRef.shown).toHaveLength(1);
    expect(quizToastRef.shown[0]).toMatchObject({ quizId: "qz-1", sourceLabel: "Quiz" });
    // The client-side quiz card landed in the persisted session chat.
    const record = await readConversation("5d3f2a10-7b6c-4e2e-9c2f-3f5a6b7c8d99");
    const quizTurn = record?.turns.find((turn) => turn.id === "quiz-qz-1");
    expect(quizTurn).toBeTruthy();
    expect(quizTurn?.quiz).toMatchObject({ quizId: "qz-1", questionCount: 1, source: "selection" });
    // No AI stream for the quiz action.
    expect(streamAIMock).not.toHaveBeenCalled();
  });

  it("selection < 20 từ → hint toast, KHÔNG gen (BE min)", async () => {
    const { deps, quizToastRef, toastRef } = makeDeps();
    const run = createQuickActionRunner(deps);

    await run("quiz", "chỉ ba từ");

    expect(generateQuizMock).not.toHaveBeenCalled();
    expect(quizToastRef.shown).toHaveLength(0);
    expect(toastRef.states[0]).toMatchObject({ status: "error" });
  });

  it("Privacy Mode → quiz vẫn gen + toast, nhưng KHÔNG ghi chat card", async () => {
    const { getStorageAdapter } = await import("@/shared/services/storageAdapter");
    await getStorageAdapter().set(STORAGE_KEYS.settings, { ...SETTINGS, privacy_mode_enabled: true });
    generateQuizMock.mockResolvedValue({
      ok: true,
      quizId: "qz-2",
      questions: [{ question_id: 1, question_text: "Q", options: ["a", "b"] }],
    });
    const { deps, quizToastRef } = makeDeps();
    const run = createQuickActionRunner(deps);

    await run("quiz", "một hai ba bốn năm sáu bảy tám chín mười " + "từ ".repeat(12));

    expect(quizToastRef.shown).toHaveLength(1);
    const record = await readConversation("5d3f2a10-7b6c-4e2e-9c2f-3f5a6b7c8d99");
    expect(record?.turns.some((turn) => turn.id === "quiz-qz-2") ?? false).toBe(false);
  });

  it("sensitive hit → chỉ mở strong-warning modal, KHÔNG toast lỗi", async () => {
    generateQuizMock.mockResolvedValue({ ok: false, kind: "sensitive" });
    const { deps, quizToastRef, toastRef } = makeDeps();
    const run = createQuickActionRunner(deps);

    await run("quiz", "một hai ba bốn năm sáu bảy tám chín mười " + "từ ".repeat(12));

    expect(quizToastRef.shown).toHaveLength(0);
    expect(toastRef.states).toHaveLength(0);
  });
});


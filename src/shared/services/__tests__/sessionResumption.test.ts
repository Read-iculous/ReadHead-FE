/**
 * FE-35 — sessionResumption: the auto-rebind orchestrator. Every guard and
 * every bind outcome maps to an explicit, NEVER-FORCED result.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { autoRebindSession, type ResumptionDeps } from "@/shared/services/sessionResumption";
import type { BindOutcome } from "@/shared/services/conversationBindService";
import type { ChatTurn } from "@/shared/stores/useChatStore";

function fakeDeps(over: Partial<ResumptionDeps> = {}): ResumptionDeps & {
  bindCalls: Array<{ conversationId: string; readingSessionId: string; pageUrl: string }>;
  applied: Array<{ sessionId: string; conversationId: string; turns: ChatTurn[] }>;
  busy: Array<{ sessionId: string; detail: string }>;
  forgotten: string[];
} {
  const state = {
    bindCalls: [] as Array<{ conversationId: string; readingSessionId: string; pageUrl: string }>,
    applied: [] as Array<{ sessionId: string; conversationId: string; turns: ChatTurn[] }>,
    busy: [] as Array<{ sessionId: string; detail: string }>,
    forgotten: [] as string[],
  };
  const deps: ResumptionDeps = {
    lookup: vi.fn().mockResolvedValue("conv-old"),
    bind: vi.fn().mockImplementation(async (input) => {
      state.bindCalls.push(input);
      return { kind: "bound", conversationId: input.conversationId } satisfies BindOutcome;
    }),
    loadMessages: vi.fn().mockResolvedValue([
      {
        id: "m1",
        role: "user" as const,
        text: "Câu hỏi cũ",
        createdAt: "2026-12-07T00:00:00Z",
        streaming: false,
        citations: [],
      },
    ]),
    forget: vi.fn().mockImplementation(async (_userId: string, conversationId: string) => {
      state.forgotten.push(conversationId);
    }),
    apply: vi.fn().mockImplementation((sessionId, conversationId, turns) => {
      state.applied.push({ sessionId, conversationId, turns });
    }),
    showBusy: vi.fn().mockImplementation((sessionId: string, detail: string) => {
      state.busy.push({ sessionId, detail });
    }),
    ...over,
  };
  return Object.assign(deps, state);
}

const BASE_INPUT = {
  userId: "user-1",
  sessionId: "sess-new",
  pageUrl: "https://example.com/article",
  readingSessionId: "sess-new",
  hasConversation: false,
  hasRunningStream: false,
  privacyMode: false,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("guards (never touch an active session)", () => {
  it("privacy mode → skipped-privacy, NO index lookup (no resumable trail)", async () => {
    const deps = fakeDeps();
    const outcome = await autoRebindSession({ ...BASE_INPUT, privacyMode: true, deps });
    expect(outcome).toBe("skipped-privacy");
    expect(deps.lookup).not.toHaveBeenCalled();
    expect(deps.bind).not.toHaveBeenCalled();
  });

  it("a running stream → skipped-streaming (never mid-stream rebind)", async () => {
    const deps = fakeDeps();
    const outcome = await autoRebindSession({ ...BASE_INPUT, hasRunningStream: true, deps });
    expect(outcome).toBe("skipped-streaming");
    expect(deps.lookup).not.toHaveBeenCalled();
  });

  it("an already-bound session → skipped-bound", async () => {
    const deps = fakeDeps();
    const outcome = await autoRebindSession({ ...BASE_INPUT, hasConversation: true, deps });
    expect(outcome).toBe("skipped-bound");
    expect(deps.bind).not.toHaveBeenCalled();
  });

  it("anonymous → skipped-anon (per-profile index needs a userId)", async () => {
    const deps = fakeDeps();
    const outcome = await autoRebindSession({ ...BASE_INPUT, userId: "", deps });
    expect(outcome).toBe("skipped-anon");
    expect(deps.lookup).not.toHaveBeenCalled();
  });

  it("index miss → no-history: a genuinely fresh URL binds nothing", async () => {
    const deps = fakeDeps({ lookup: vi.fn().mockResolvedValue(null) });
    const outcome = await autoRebindSession({ ...BASE_INPUT, deps });
    expect(outcome).toBe("no-history");
    expect(deps.bind).not.toHaveBeenCalled();
  });
});

describe("happy path — the old conversation continues without losing turns", () => {
  it("rebinds with the FRESH session id + unchanged page_url, then backfills", async () => {
    const deps = fakeDeps();
    const outcome = await autoRebindSession({ ...BASE_INPUT, deps });

    expect(outcome).toBe("resumed");
    expect(deps.bindCalls[0]).toEqual({
      conversationId: "conv-old",
      readingSessionId: "sess-new", // the NEW reading session
      pageUrl: "https://example.com/article", // unchanged
    });
    expect(deps.applied[0]).toEqual({
      sessionId: "sess-new",
      conversationId: "conv-old",
      turns: [expect.objectContaining({ id: "m1", text: "Câu hỏi cũ" })],
    });
  });

  it("bind succeeds but the message fetch fails → still bound (turns continue)", async () => {
    const deps = fakeDeps({ loadMessages: vi.fn().mockResolvedValue(null) });
    const outcome = await autoRebindSession({ ...BASE_INPUT, deps });
    expect(outcome).toBe("bound-no-messages");
    expect(deps.applied[0].conversationId).toBe("conv-old");
    expect(deps.applied[0].turns).toEqual([]);
  });
});

describe("failure paths (explicit, never forced)", () => {
  it("400 TAB_CONTEXT_MISMATCH → mismatch: skip, fresh session, no retry with a changed URL", async () => {
    const deps = fakeDeps();
    const bindFn = deps.bind as unknown as ReturnType<typeof vi.fn>;
    bindFn.mockResolvedValue({ kind: "mismatch" });
    const outcome = await autoRebindSession({ ...BASE_INPUT, deps });
    expect(outcome).toBe("mismatch");
    // Never forced: exactly one bind attempt with the ORIGINAL url.
    expect(bindFn.mock.calls).toHaveLength(1);
    expect(bindFn.mock.calls[0][0]).toEqual({
      conversationId: "conv-old",
      readingSessionId: "sess-new",
      pageUrl: "https://example.com/article",
    });
    expect(deps.apply).not.toHaveBeenCalled();
    // The stale-ish entry is NOT dropped on a mismatch (URL identity kept).
    expect(deps.forgotten).toHaveLength(0);
  });

  it("409 CONVERSATION_BUSY → the wait modal is shown for the session", async () => {
    const deps = fakeDeps({ bind: vi.fn().mockResolvedValue({ kind: "busy" }) });
    const outcome = await autoRebindSession({ ...BASE_INPUT, deps });
    expect(outcome).toBe("busy");
    expect(deps.busy[0]).toMatchObject({ sessionId: "sess-new" });
    expect(deps.apply).not.toHaveBeenCalled();
  });

  it("503 SERVICE_DEGRADED → degraded: skip silently, index kept for a later retry", async () => {
    const deps = fakeDeps({ bind: vi.fn().mockResolvedValue({ kind: "degraded" }) });
    const outcome = await autoRebindSession({ ...BASE_INPUT, deps });
    expect(outcome).toBe("degraded");
    expect(deps.forgotten).toHaveLength(0);
    expect(deps.apply).not.toHaveBeenCalled();
  });

  it("404 CONVERSATION_NOT_FOUND → stale: the dead index entry is dropped", async () => {
    const deps = fakeDeps({ bind: vi.fn().mockResolvedValue({ kind: "not-found" }) });
    const outcome = await autoRebindSession({ ...BASE_INPUT, deps });
    expect(outcome).toBe("stale");
    expect(deps.forgotten).toEqual(["conv-old"]);
  });

  it("offline/unreachable → skip, index kept (a later visit can still rebind)", async () => {
    const deps = fakeDeps({ bind: vi.fn().mockResolvedValue({ kind: "unreachable" }) });
    const outcome = await autoRebindSession({ ...BASE_INPUT, deps });
    expect(outcome).toBe("unreachable");
    expect(deps.forgotten).toHaveLength(0);
    expect(deps.apply).not.toHaveBeenCalled();
  });
});

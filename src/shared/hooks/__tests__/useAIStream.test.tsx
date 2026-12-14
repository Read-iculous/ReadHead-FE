import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StreamInterruptedError } from "@/shared/services/sseStreamReader";
import { createLocalStorageIdentityStore, setIdentityStore } from "@/shared/services/identity";
import { useAIStream } from "@/shared/hooks/useAIStream";
import type { AIStreamRequest } from "@/shared/types/ai";
import { encoder, frame, sseResponse } from "../../services/__tests__/sseTestUtils";

const USER_ID = "33333333-3333-4333-8333-333333333333";

const START = frame("start", { conversation_id: "c-1", message_id: "m-1" });
const DONE = frame("done", {
  message_id: "m-1",
  finish_reason: "stop",
  provider: "openai",
  model: "gpt-4o-mini",
  total_tokens: 42,
  input_tokens: 30,
  output_tokens: 12,
  is_grounded: true,
  uncertainty_flag: false,
  grounding_notes: null,
});

const payload: AIStreamRequest = { task: "chat", page_url: "https://a.b" };

/** Drain enough microtasks for startTurn's async engine to reach its read loop. */
async function flushTurn(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

beforeEach(() => {
  setIdentityStore(createLocalStorageIdentityStore(window.localStorage));
  window.localStorage.setItem("readhead_auth", JSON.stringify({ userId: USER_ID }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.localStorage.clear();
});

describe("useAIStream (FE-04)", () => {
  it("accumulates token text and finishes with done metadata", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sseResponse([
          encoder.encode(
            START +
              frame("token", { content: "Xin ", index: 0 }) +
              frame("token", { content: "chào", index: 1 }) +
              frame("citation", { source_id: "p-1", text_snippet: "s", is_grounded: true, confidence: null }) +
              DONE,
          ),
        ]).response,
      ),
    );

    const { result } = renderHook(() => useAIStream());
    act(() => result.current.startTurn(payload));

    await waitFor(() => expect(result.current.state.status).toBe("idle"));
    expect(result.current.state.text).toBe("Xin chào");
    expect(result.current.state.citations).toHaveLength(1);
    expect(result.current.state.doneMeta?.total_tokens).toBe(42);
    expect(result.current.state.startMeta).toEqual({ conversation_id: "c-1", message_id: "m-1" });
    expect(result.current.state.error).toBeNull();
    expect(result.current.state.wasStopped).toBe(false);
  });

  it("duplicate-submit guard: a second startTurn while streaming is a no-op", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(sseResponse([encoder.encode(START)], { hangOpen: true }).response),
    );

    const { result } = renderHook(() => useAIStream());
    act(() => result.current.startTurn(payload));
    await act(async () => {
      await flushTurn();
    });
    expect(result.current.state.status).toBe("streaming");

    act(() => result.current.startTurn({ ...payload, user_prompt: "double click" }));
    act(() => result.current.startTurn({ ...payload, user_prompt: "key repeat" }));

    expect(vi.mocked(fetch).mock.calls).toHaveLength(1);

    act(() => result.current.stop());
    await waitFor(() => expect(result.current.state.status).toBe("idle"));
  });

  it("stop preserves partial text and flags wasStopped without an error", async () => {
    const stream = sseResponse(
      [encoder.encode(START + frame("token", { content: "một phần văn", index: 0 }))],
      { hangOpen: true },
    );
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(stream.response));

    const { result } = renderHook(() => useAIStream());
    act(() => result.current.startTurn(payload));
    await act(async () => {
      await flushTurn();
    });
    expect(result.current.state.text).toBe("một phần văn");

    act(() => result.current.stop());
    await waitFor(() => expect(result.current.state.status).toBe("idle"));

    expect(result.current.state.text).toBe("một phần văn");
    expect(result.current.state.wasStopped).toBe(true);
    expect(result.current.state.error).toBeNull();
  });

  it("silent disconnect surfaces StreamInterruptedError and keeps partial text", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sseResponse([encoder.encode(START + frame("token", { content: "nửa câu", index: 0 }))]).response,
      ),
    );

    const { result } = renderHook(() => useAIStream());
    act(() => result.current.startTurn(payload));

    await waitFor(() => expect(result.current.state.status).toBe("idle"));
    expect(result.current.state.text).toBe("nửa câu");
    expect(result.current.state.error).toBeInstanceOf(StreamInterruptedError);
    expect(result.current.state.doneMeta).toBeNull();
    expect(result.current.state.wasStopped).toBe(false);
  });

  it("in-stream error events surface a typed error while keeping partial text", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sseResponse([
          encoder.encode(
            START +
              frame("token", { content: "đã có chút", index: 0 }) +
              frame("error", { code: "UPSTREAM_KEY_INVALID", detail: "API key invalid", field: null }),
          ),
        ]).response,
      ),
    );

    const { result } = renderHook(() => useAIStream());
    act(() => result.current.startTurn(payload));

    await waitFor(() => expect(result.current.state.status).toBe("idle"));
    const error = result.current.state.error as Error & { code?: string };
    expect(error.name).toBe("StreamEventError");
    expect(error.code).toBe("UPSTREAM_KEY_INVALID");
    expect(result.current.state.text).toBe("đã có chút");
  });

  it("reset returns the hook to its pristine state and kills an in-flight turn", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(sseResponse([encoder.encode(START)], { hangOpen: true }).response),
    );

    const { result } = renderHook(() => useAIStream());
    act(() => result.current.startTurn(payload));
    await act(async () => {
      await flushTurn();
    });

    act(() => result.current.reset());
    await waitFor(() => expect(result.current.state.status).toBe("idle"));
    expect(result.current.state.text).toBe("");
    expect(result.current.state.startMeta).toBeNull();

    // The stale turn's events must not resurrect state.
    await act(async () => {
      await flushTurn();
    });
    expect(result.current.state.status).toBe("idle");
  });
});

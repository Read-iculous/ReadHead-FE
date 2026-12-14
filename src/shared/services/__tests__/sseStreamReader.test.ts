import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SSEParser,
  StreamConcurrencyError,
  StreamInterruptedError,
  getActiveStreamCount,
  streamAI,
} from "@/shared/services/sseStreamReader";
import { createLocalStorageIdentityStore, setIdentityStore } from "@/shared/services/identity";
import type { StreamEvent } from "@/shared/types/ai";
import { encoder, frame, sseResponse } from "./sseTestUtils";

const USER_ID = "22222222-2222-4222-8222-222222222222";

const START = frame("start", { conversation_id: "c-1", message_id: "m-1" });
const DONE = frame("done", {
  message_id: "m-1",
  finish_reason: "stop",
  provider: "openai",
  model: "gpt-4o-mini",
  total_tokens: null,
  input_tokens: null,
  output_tokens: null,
  is_grounded: true,
  uncertainty_flag: false,
  grounding_notes: null,
});

const noop = () => undefined;
const turn = (signal: AbortSignal, onEvent: (e: StreamEvent) => void = noop) =>
  streamAI({ task: "chat", page_url: "https://a.b" }, signal, onEvent);

beforeEach(() => {
  setIdentityStore(createLocalStorageIdentityStore(window.localStorage));
  window.localStorage.setItem("readhead_auth", JSON.stringify({ userId: USER_ID }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.localStorage.clear();
});

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

describe("SSEParser — framing (FE-04)", () => {
  const consume = (): { events: StreamEvent[]; fn: (e: StreamEvent) => void } => {
    const events: StreamEvent[] = [];
    return { events, fn: (e) => events.push(e) };
  };

  it("reassembles multi-byte UTF-8 characters split across pushes", () => {
    const { events, fn } = consume();
    const parser = new SSEParser();
    const full = frame("token", { content: "Tiếng Việt 😀 ok", index: 0 });
    const bytes = encoder.encode(full);
    // Cut inside the emoji's 4-byte sequence and inside the JSON string.
    const cut = full.indexOf("😀") + 2;
    parser.push(new TextDecoder().decode(bytes.slice(0, cut), { stream: true }), fn);
    parser.push(new TextDecoder().decode(bytes.slice(cut)), fn);
    expect(events).toHaveLength(1);
    expect((events[0].data as { content: string }).content).toBe("Tiếng Việt 😀 ok");
  });

  it("handles CRLF framing and multi-line data", () => {
    const { events, fn } = consume();
    const parser = new SSEParser();
    parser.push(
      "event: token\r\ndata: {\"content\":\r\ndata: \"xác\",\r\ndata: \"index\":1}\r\n\r\n",
      fn,
    );
    expect(events).toEqual([{ type: "token", data: { content: "xác", index: 1 } }]);
  });

  it("ignores heartbeat comment frames as events", () => {
    const { events, fn } = consume();
    const parser = new SSEParser();
    parser.push(": hb\n\n", fn);
    expect(events).toHaveLength(0);
  });

  it("buffers partial frames until the blank-line boundary arrives", () => {
    const { events, fn } = consume();
    const parser = new SSEParser();
    parser.push("event: token\ndata: {\"content\":\"ab", fn);
    expect(events).toHaveLength(0);
    parser.push("c\"}\n\n", fn);
    expect(events).toEqual([{ type: "token", data: { content: "abc" } }]);
  });

  it("throws on malformed JSON payloads instead of emitting garbage", () => {
    const { fn } = consume();
    const parser = new SSEParser();
    expect(() => parser.push("event: token\ndata: {broken\n\n", fn)).toThrow(
      "SSE trả dữ liệu không hợp lệ.",
    );
  });
});

// ---------------------------------------------------------------------------
// streamAI — engine behaviors
// ---------------------------------------------------------------------------

describe("streamAI — engine (FE-04)", () => {
  it("dispatches typed events through a fragmented chunk stream", async () => {
    const payload = encoder.encode(
      START + frame("token", { content: "Xin chào", index: 0 }) + DONE,
    );
    // Break the byte stream into awkward boundaries (1 byte, prime sizes…).
    const chunks: Uint8Array[] = [];
    let offset = 0;
    for (const size of [1, 7, 13, 29, 64, 250]) {
      if (offset >= payload.length) break;
      chunks.push(payload.slice(offset, offset + size));
      offset += size;
    }
    if (offset < payload.length) chunks.push(payload.slice(offset));

    const events: StreamEvent[] = [];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse(chunks).response));

    await turn(new AbortController().signal, (e) => events.push(e));

    expect(events.map((e) => e.type)).toEqual(["start", "token", "done"]);
    expect((events[1].data as { content: string }).content).toBe("Xin chào");
    // Nullable usage metadata passes through verbatim.
    expect((events[2].data as { total_tokens: number | null }).total_tokens).toBeNull();
  });

  it("keeps only the first terminal event and ignores post-done frames", async () => {
    const bytes = encoder.encode(
      START +
        DONE +
        frame("token", { content: "GHOST", index: 99 }) +
        frame("error", { code: "X", detail: "late" }),
    );
    const events: StreamEvent[] = [];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse([bytes]).response));

    await turn(new AbortController().signal, (e) => events.push(e));

    expect(events.map((e) => e.type)).toEqual(["start", "done"]);
  });

  it("throws StreamInterruptedError on EOF without a terminal event", async () => {
    const bytes = encoder.encode(START + frame("token", { content: "một phần", index: 0 }));
    const events: StreamEvent[] = [];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse([bytes]).response));

    await expect(turn(new AbortController().signal, (e) => events.push(e))).rejects.toBeInstanceOf(
      StreamInterruptedError,
    );
    // Partial text was dispatched before the silent disconnect.
    expect((events[1].data as { content: string }).content).toBe("một phần");
  });

  it("idle watchdog: heartbeat bytes reset the timer; 30s silence → silent disconnect", async () => {
    vi.useFakeTimers();
    const stream = sseResponse([encoder.encode(START)], { hangOpen: true });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(stream.response));
    const pending = turn(new AbortController().signal);
    // Attach the rejection handler immediately — the watchdog rejects mid-run.
    const rejection = expect(pending).rejects.toMatchObject({
      name: "StreamInterruptedError",
      reason: "idle-timeout",
    });
    await vi.advanceTimersByTimeAsync(0);

    // 25s of silence, then the BE heartbeat comment arrives — timer resets.
    await vi.advanceTimersByTimeAsync(25_000);
    stream.send(encoder.encode(": hb\n\n"));
    // 25s more (50s total elapsed, but only 25s since the last byte) → alive.
    await vi.advanceTimersByTimeAsync(25_000);
    // 5s more → 30s with zero bytes → silent disconnect.
    await vi.advanceTimersByTimeAsync(5_000);

    await rejection;
  });

  it("user stop aborts immediately, cancels the reader, and releases the slot", async () => {
    vi.useFakeTimers();
    const stream = sseResponse([encoder.encode(START)], { hangOpen: true });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(stream.response));
    const controller = new AbortController();
    const pending = turn(controller.signal);
    await vi.advanceTimersByTimeAsync(0);

    expect(getActiveStreamCount()).toBe(1);
    controller.abort();
    await expect(pending).rejects.toThrow(/abort/i);
    expect(stream.cancelSpy).toHaveBeenCalled();
    expect(getActiveStreamCount()).toBe(0);
  });

  it("blocks the 3rd concurrent stream client-side before any handshake", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(() => sseResponse([], { hangOpen: true }).response);
    vi.stubGlobal("fetch", fetchMock);

    const c1 = new AbortController();
    const c2 = new AbortController();
    const first = turn(c1.signal);
    const second = turn(c2.signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(getActiveStreamCount()).toBe(2);

    await expect(turn(new AbortController().signal)).rejects.toBeInstanceOf(
      StreamConcurrencyError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);

    c1.abort();
    c2.abort();
    await expect(first).rejects.toThrow(/abort/i);
    await expect(second).rejects.toThrow(/abort/i);
    expect(getActiveStreamCount()).toBe(0);
  });

  it("rejects without identity before touching fetch", async () => {
    window.localStorage.clear();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(turn(new AbortController().signal)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("releases its slot even when the handshake fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("nope", { status: 500 })));
    for (let i = 0; i < 3; i += 1) {
      await expect(turn(new AbortController().signal)).rejects.toThrow();
    }
    expect(getActiveStreamCount()).toBe(0);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./apiClient";
import { clearSession, writeSession } from "./session";
import { SSEParser, streamAI } from "./sseStreamReader";
import { truncateUtf8, utf8Size } from "./utf8";
import type { StreamEvent, StreamRequest } from "@/shared/types/api";

const request: StreamRequest = {
  task: "chat",
  page_url: "https://example.com",
  tab_id: 1,
  reading_session_id: "session-a",
  selected_text: "Example source",
  page_content: "",
  user_prompt: "Explain",
  content_type: "html_article",
};
const identity = {
  userId: "7694e4e8-3c9c-4a4b-9fb5-748e21c7af73",
  identity: "selection-a",
};
afterEach(async () => {
  await clearSession();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("access by user ID", () => {
  it("sends X-User-ID without Bearer tokens or auth endpoint calls", async () => {
    await writeSession(identity);
    const fetcher = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: { id: identity.userId } }), {
        status: 200,
      }),
    );
    vi.stubGlobal("fetch", fetcher);
    await api("/users/me");
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/api/v1/users/me");
    expect(new Headers(init.headers).get("X-User-ID")).toBe(identity.userId);
    expect(new Headers(init.headers).has("Authorization")).toBe(false);
  });
  it("does not send protected requests without a selected identity", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(api("/api-keys")).rejects.toBeInstanceOf(ApiError);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("handles empty 204 responses and never retries rejected writes", async () => {
    await writeSession(identity);
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: "RATE_LIMIT_EXCEEDED", detail: "Wait" }),
          { status: 429, headers: { "Retry-After": "12" } },
        ),
      );
    vi.stubGlobal("fetch", fetcher);
    await expect(
      api("/api-keys/gemini", { method: "DELETE" }),
    ).resolves.toBeUndefined();
    await expect(
      api("/ai/stream", { method: "POST", json: request }),
    ).rejects.toMatchObject({ status: 429, retryAfter: 12 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("does not publish a late response after user switching", async () => {
    await writeSession(identity);
    let resolveResponse!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveResponse = resolve;
          }),
      ),
    );
    const pending = api("/users/me");
    await vi.waitFor(() => expect(resolveResponse).toBeDefined());
    await writeSession({ userId: "other", identity: "selection-b" });
    resolveResponse(new Response('{"data":{"email":"previous-user"}}'));
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("UTF-8 payload boundaries", () => {
  it.each([0, 1, 2, 3, 4, 7, 13])(
    "never splits Unicode at %i bytes",
    (limit) => {
      const output = truncateUtf8("🙂 Tiếng Việt", limit);
      expect(utf8Size(output)).toBeLessThanOrEqual(limit);
      expect(output).not.toContain("\ufffd");
      expect("🙂 Tiếng Việt".startsWith(output)).toBe(true);
    },
  );
});

describe("SSE protocol", () => {
  it("assembles split CRLF frames, ignores heartbeat comments, and joins multi-line data", () => {
    const parser = new SSEParser();
    const events: StreamEvent[] = [];
    for (const part of [
      ": hb\r\n\r",
      '\nevent: token\r\ndata: {"content":\r\n',
      'data: "Xin chào", "index":0}\r\n\r',
      "\n",
    ])
      parser.push(part, (event) => events.push(event));
    expect(events).toEqual([
      { type: "token", data: { content: "Xin chào", index: 0 } },
    ]);
  });
  it("preserves split UTF-8 tokens and recognizes a terminal done frame", async () => {
    await writeSession(identity);
    const bytes = new TextEncoder().encode(
      'event: token\ndata: {"content":"🙂 tiếng Việt", "index":0}\n\nevent: done\ndata: {"finish_reason":"stop"}\n\n',
    );
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
        controller.close();
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(body, {
          headers: { "Content-Type": "text/event-stream" },
        }),
      ),
    );
    const events: StreamEvent[] = [];
    await streamAI(request, new AbortController().signal, (event) =>
      events.push(event),
    );
    expect(events[0]).toMatchObject({
      type: "token",
      data: { content: "🙂 tiếng Việt" },
    });
    expect(events.at(-1)?.type).toBe("done");
  });
  it("treats EOF without a terminal frame as interrupted and does not reconnect", async () => {
    await writeSession(identity);
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(
          'event: token\ndata: {"content":"partial","index":0}\n\n',
          { headers: { "Content-Type": "text/event-stream" } },
        ),
      );
    vi.stubGlobal("fetch", fetcher);
    const events: StreamEvent[] = [];
    await expect(
      streamAI(request, new AbortController().signal, (event) =>
        events.push(event),
      ),
    ).rejects.toThrow("Mất kết nối");
    expect(events[0]).toMatchObject({ type: "token" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("handles JSON handshake failures before attempting to parse SSE", async () => {
    await writeSession(identity);
    const fetcher = vi.fn().mockResolvedValue(
      new Response('{"code":"NO_ACTIVE_API_KEY","detail":"Add key"}', {
        status: 400,
      }),
    );
    vi.stubGlobal("fetch", fetcher);
    const events = vi.fn();
    await expect(
      streamAI(request, new AbortController().signal, events),
    ).rejects.toMatchObject({ body: { code: "NO_ACTIVE_API_KEY" } });
    expect(events).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

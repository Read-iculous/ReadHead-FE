/**
 * Native fetch SSE streaming engine (FE-04) — ADR-05 (EventSource cannot POST),
 * per api/sse-streaming.md and extension-backend-contract.md §6.
 *
 * Run from UI document contexts (Side Panel / web portal) — NEVER the MV3
 * service worker (30s idle termination would cut long generations) and never
 * the popup (no composer).
 *
 * Framing: incremental UTF-8 decoding (multi-byte chars split across network
 * chunks never corrupt), CRLF/LF, multi-line `data:`, comment frames (`: hb`)
 * ignored as events but still resetting the idle watchdog (they are bytes).
 * Terminal discipline: exactly one terminal event (`done`|`error`) ends the
 * turn; EOF without a terminal or 30s without ANY byte is a silent disconnect
 * (StreamInterruptedError) — recovery is always an explicit user Retry, the
 * client never auto-reconnects (FR-ERR-04).
 */
import type { StreamEvent, StreamErrorData, AIStreamRequest } from "@/shared/types/ai";
import { ApiError, responseError, SESSION_END_CODES } from "./apiClient";
import { streamUrlFor, tunnelHeaders } from "./config";
import { currentIdentity, getIdentityStore, resolveApiOrigin } from "./identity";

/**
 * Content-script context: Chrome 85+ enforces page-origin CORS on content
 * script fetches, so the SSE handshake rides a Port to the service worker
 * ("sse-proxy", background/apiProxy.ts) which streams chunks back. The
 * parser/watchdog/concurrency logic below is unchanged — only the byte
 * source differs.
 */
function isContentScriptContext(): boolean {
  return (
    typeof chrome !== "undefined" &&
    typeof chrome.runtime?.id === "string" &&
    typeof location !== "undefined" &&
    !location.protocol.startsWith("chrome-extension")
  );
}

interface StreamHandshake {
  ok: boolean;
  status: number;
  headers: Headers;
  body: ReadableStream<Uint8Array> | null;
  json(): Promise<unknown>;
}

/** Open the proxied stream and adapt Port messages to a Response-like shape. */
function openProxiedStream(
  url: string,
  headers: Record<string, string>,
  body: string,
  controller: AbortController,
): Promise<StreamHandshake> {
  return new Promise((resolve, reject) => {
    const port = chrome.runtime.connect({ name: "sse-proxy" });
    const decoder = new TextDecoder();
    const errorChunks: Uint8Array[] = [];
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
    let handshakeDone = false;

    const cleanup = () => {
      port.onMessage.removeListener(onMessage);
      port.onDisconnect.removeListener(onDisconnect);
    };
    const fail = (message: string) => {
      if (handshakeDone) return;
      handshakeDone = true;
      cleanup();
      reject(new Error(message));
    };
    const onDisconnect = () => {
      if (streamController) {
        try {
          streamController.close();
        } catch {
          // already closed/errored
        }
      }
      fail("PROXY_DISCONNECTED");
    };
    const onMessage = (raw: unknown) => {
      if (!raw || typeof raw !== "object") return;
      const m = raw as {
        status?: number;
        contentType?: string | null;
        chunk?: Uint8Array;
        done?: boolean;
        error?: string;
      };
      if (typeof m.status === "number") {
        handshakeDone = true;
        cleanup();
        const responseHeaders = new Headers();
        if (m.contentType) responseHeaders.set("Content-Type", m.contentType);
        const ok = m.status >= 200 && m.status < 300;
        let jsonResolve: (v: unknown) => void = () => undefined;
        const jsonPromise = new Promise<unknown>((r) => (jsonResolve = r));
        const bodyStream = ok
          ? new ReadableStream<Uint8Array>({
              start(sc) {
                streamController = sc;
              },
              cancel() {
                port.disconnect();
              },
            })
          : null;
        controller.signal.addEventListener("abort", () => port.disconnect(), { once: true });
        // Continue listening for body bytes / termination on this port.
        port.onMessage.addListener((next: unknown) => {
          const n = next as { chunk?: Uint8Array; done?: boolean; error?: string };
          if (n?.chunk) {
            const bytes = new Uint8Array(n.chunk);
            if (ok && streamController) streamController.enqueue(bytes);
            else if (!ok) errorChunks.push(bytes);
            return;
          }
          if (n?.done) {
            if (ok && streamController) {
              try {
                streamController.close();
              } catch {
                // already closed
              }
            }
            jsonResolve(null);
            port.disconnect();
            return;
          }
          if (n?.error) {
            if (ok && streamController) streamController.error(new Error(n.error));
            jsonResolve(null);
            port.disconnect();
          }
        });
        resolve({
          ok,
          status: m.status,
          headers: responseHeaders,
          body: bodyStream,
          json: async () => {
            await jsonPromise;
            const text = decoder.decode(mergeChunks(errorChunks));
            if (!text) return null;
            try {
              return JSON.parse(text);
            } catch {
              return null;
            }
          },
        });
        return;
      }
      if (m.error) fail(m.error ?? "PROXY_ERROR");
    };
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(onDisconnect);
    port.postMessage({ method: "POST", url, headers, body });
  });
}

function mergeChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

const IDLE_WATCHDOG_MS = 30_000;
const MAX_FRAME_BYTES = 1_048_576;
const EVENT_TYPES = ["start", "token", "citation", "done", "error"] as const;

/** Stateful SSE frame assembler. Feed decoded text; frames complete on LF LF,
 * CRLF CRLF or a mixed boundary. Multi-line data re-joins with LF per SSE spec. */
export class SSEParser {
  private buffer = "";

  push(text: string, consume: (event: StreamEvent) => void): void {
    this.buffer += text;
    let match: RegExpExecArray | null;
    while ((match = /\r?\n\r?\n/.exec(this.buffer))) {
      const frame = this.buffer.slice(0, match.index);
      this.buffer = this.buffer.slice(match.index + match[0].length);
      this.emitFrame(frame, consume);
    }
    if (this.buffer.length > MAX_FRAME_BYTES) {
      throw new Error("SSE frame vượt giới hạn an toàn.");
    }
  }

  private emitFrame(frame: string, consume: (event: StreamEvent) => void): void {
    let name: string | null = null;
    const data: string[] = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith("event:")) name = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      // Comment lines (`: hb`) carry no event/data and are intentionally dropped.
    }
    if (!data.length || !name || !EVENT_TYPES.includes(name as StreamEvent["type"])) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data.join("\n"));
    } catch {
      throw new Error("SSE trả dữ liệu không hợp lệ.");
    }
    if (!parsed || typeof parsed !== "object") {
      throw new Error("SSE trả dữ liệu không hợp lệ.");
    }
    consume({ type: name, data: parsed } as StreamEvent);
  }
}

// ---------------------------------------------------------------------------
// Client-side concurrency guard — max 2 active streams (sse-streaming.md §5).
// The server enforces its own limit (429 STREAM_CONCURRENCY_EXCEEDED); this
// local guard blocks the 3rd request before it spends a handshake.
// ---------------------------------------------------------------------------

export const MAX_CONCURRENT_STREAMS = 2;

export class StreamConcurrencyError extends Error {
  readonly code = "STREAM_CONCURRENCY_EXCEEDED";
  constructor() {
    super(
      `Bạn đã đạt tối đa ${MAX_CONCURRENT_STREAMS} luồng AI đồng thời. Hãy chờ một luồng kết thúc.`,
    );
    this.name = "StreamConcurrencyError";
  }
}

let activeStreams = 0;
const activeListeners = new Set<() => void>();

export function getActiveStreamCount(): number {
  return activeStreams;
}

export function subscribeActiveStreams(listener: () => void): () => void {
  activeListeners.add(listener);
  return () => {
    activeListeners.delete(listener);
  };
}

function acquireStreamSlot(): void {
  if (activeStreams >= MAX_CONCURRENT_STREAMS) throw new StreamConcurrencyError();
  activeStreams += 1;
}

function releaseStreamSlot(): void {
  activeStreams = Math.max(0, activeStreams - 1);
  for (const listener of activeListeners) listener();
}

// ---------------------------------------------------------------------------
// Silent disconnect
// ---------------------------------------------------------------------------

export class StreamInterruptedError extends Error {
  /** "eof" = body ended without a terminal event; "idle-timeout" = 30s no bytes. */
  readonly reason: "eof" | "idle-timeout";
  constructor(reason: "eof" | "idle-timeout") {
    super(
      reason === "idle-timeout"
        ? "Không nhận được dữ liệu trong 30 giây. Kết nối bị gián đoạn trước khi phản hồi hoàn tất."
        : "Mất kết nối trước khi phản hồi hoàn tất. Nội dung đã nhận được giữ lại.",
    );
    this.name = "StreamInterruptedError";
    this.reason = reason;
  }
}

function abortableRead(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  controller: AbortController,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    if (controller.signal.aborted) {
      onAbort();
      return;
    }
    controller.signal.addEventListener("abort", onAbort, { once: true });
    reader
      .read()
      .then((result) => {
        controller.signal.removeEventListener("abort", onAbort);
        resolve(result);
      })
      .catch((error: unknown) => {
        controller.signal.removeEventListener("abort", onAbort);
        reject(error);
      });
  });
}

async function purgeOnSessionEnd(errorData: StreamErrorData): Promise<void> {
  if (SESSION_END_CODES.has(errorData.code)) {
    await getIdentityStore().clear();
  }
}

/**
 * Open `POST /api/v1/ai/stream`, dispatch typed events until a terminal frame.
 * Auth at handshake only (X-User-ID mode); never mid-stream re-auth.
 * Throws: ApiError (handshake/HTTP), StreamConcurrencyError (guard),
 * StreamInterruptedError (silent disconnect), AbortError (caller stop).
 */
export async function streamAI(
  payload: AIStreamRequest,
  signal: AbortSignal,
  onEvent: (event: StreamEvent) => void,
  options: { apiOrigin?: string } = {},
): Promise<void> {
  acquireStreamSlot();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) controller.abort();

  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let watchdogTimer: ReturnType<typeof setTimeout> | undefined;
  let idleTimedOut = false;

  try {
    const identity = await currentIdentity();
    if (!identity) {
      throw new ApiError(401, {
        code: "UNAUTHORIZED",
        detail: "Tạo hoặc kết nối hồ sơ để bắt đầu.",
      });
    }
    const origin = options.apiOrigin
      ? new URL(options.apiOrigin).origin
      : resolveApiOrigin(identity);

    const resetWatchdog = () => {
      clearTimeout(watchdogTimer);
      watchdogTimer = setTimeout(() => {
        idleTimedOut = true;
        controller.abort();
      }, IDLE_WATCHDOG_MS);
    };
    resetWatchdog();

    const streamHeaders = {
      ...tunnelHeaders(origin),
      "X-User-ID": identity.userId,
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    };
    const streamUrl = streamUrlFor(origin);
    const streamBody = JSON.stringify(payload);

    // Content scripts cannot fetch the backend cross-origin (Chrome 85+ page
    // CORS) — the handshake rides the worker's sse-proxy Port; every other
    // context opens the stream in this document (ADR-05).
    const response = isContentScriptContext()
      ? await openProxiedStream(streamUrl, streamHeaders, streamBody, controller)
      : await fetch(streamUrl, {
          method: "POST",
          credentials: "omit",
          headers: streamHeaders,
          body: streamBody,
          signal: controller.signal,
        });

    if (!response.ok) {
      const error = await responseError(response as unknown as Response);
      if (SESSION_END_CODES.has(error.code)) await getIdentityStore().clear();
      throw error;
    }
    if (!response.headers.get("Content-Type")?.includes("text/event-stream") || !response.body) {
      throw new Error("Backend không trả SSE stream.");
    }

    reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = new SSEParser();
    let terminal = false;
    const consume = (event: StreamEvent) => {
      if (terminal) return;
      if (event.type === "done" || event.type === "error") terminal = true;
      onEvent(event);
      if (event.type === "error") void purgeOnSessionEnd(event.data);
    };

    while (!terminal) {
      const { value, done } = await abortableRead(reader, controller);
      if (done) break;
      // Any byte — token chunk or heartbeat comment — resets the idle watchdog.
      resetWatchdog();
      parser.push(decoder.decode(value, { stream: true }), consume);
    }
    // Flush the decoder tail, then frame whatever remains (some proxies end
    // the body right after the terminal frame's final newline is missing).
    if (!terminal) parser.push(decoder.decode(), consume);

    if (!terminal) throw new StreamInterruptedError("eof");
  } catch (error) {
    if (idleTimedOut) throw new StreamInterruptedError("idle-timeout");
    throw error;
  } finally {
    clearTimeout(watchdogTimer);
    signal.removeEventListener("abort", abort);
    releaseStreamSlot();
    if (reader) {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
}

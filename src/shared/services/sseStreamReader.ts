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

    const response = await fetch(streamUrlFor(origin), {
      method: "POST",
      credentials: "omit",
      headers: {
        ...tunnelHeaders(origin),
        "X-User-ID": identity.userId,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      const error = await responseError(response);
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

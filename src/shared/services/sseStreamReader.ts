import type { StreamEvent, StreamRequest } from "@/shared/types/api";
import {
  ApiError,
  currentIdentity,
  handleAuthError,
  responseError,
} from "./apiClient";
import { streamUrlFor, API_ORIGIN, tunnelHeaders } from "./config";
import { readSession, subscribeSession } from "./session";
import { activeRequest } from "./extensionPower";

/** Stateful framing: CRLF, split UTF-8 handled by caller, comments, multi-line data. */
export class SSEParser {
  private buffer = "";
  push(text: string, consume: (event: StreamEvent) => void) {
    this.buffer += text;
    let match: RegExpExecArray | null;
    while ((match = /\r?\n\r?\n/.exec(this.buffer))) {
      const frame = this.buffer.slice(0, match.index);
      this.buffer = this.buffer.slice(match.index + match[0].length);
      let name = "";
      const data: string[] = [];
      for (const line of frame.split(/\r?\n/)) {
        if (line.startsWith("event:")) name = line.slice(6).trim();
        if (line.startsWith("data:"))
          data.push(line.slice(5).replace(/^ /, ""));
      }
      if (
        data.length &&
        ["start", "token", "citation", "done", "error"].includes(name)
      ) {
        const parsed: unknown = JSON.parse(data.join("\n"));
        if (!parsed || typeof parsed !== "object")
          throw new Error("SSE trả dữ liệu không hợp lệ.");
        consume({ type: name, data: parsed } as StreamEvent);
      }
    }
    if (this.buffer.length > 1048576)
      throw new Error("SSE frame vượt giới hạn an toàn.");
  }
}

export async function streamAI(
  payload: StreamRequest,
  signal: AbortSignal,
  onEvent: (event: StreamEvent) => void,
): Promise<void> {
  const session = await currentIdentity();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) controller.abort();
  const unsubscribe = subscribeSession(() => {
    void readSession().then((current) => {
      if (current?.identity !== session.identity) controller.abort();
    });
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let lifetime: Awaited<ReturnType<typeof activeRequest>> | undefined;
  const watchdog = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 30000);
  };
  try {
    lifetime = await activeRequest(controller.signal);
    watchdog();
    const response = await fetch(streamUrlFor(session.apiOrigin), {
      method: "POST",
      credentials: "omit",
      headers: {
        ...tunnelHeaders(session.apiOrigin || API_ORIGIN),
        "X-User-ID": session.userId,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(payload),
      signal: lifetime.signal,
    });
    if (!response.ok) {
      const error = await responseError(response);
      await handleAuthError(error, session.identity);
      throw error;
    }
    if (
      !response.headers.get("Content-Type")?.includes("text/event-stream") ||
      !response.body
    )
      throw new Error("Backend không trả SSE stream.");
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = new SSEParser();
    let terminal = false;
    const consume = (event: StreamEvent) => {
      if (terminal) return;
      if (event.type === "done" || event.type === "error") terminal = true;
      onEvent(event);
      if (event.type === "error")
        void handleAuthError(new ApiError(401, event.data), session.identity);
    };
    while (!terminal) {
      const { value, done } = await reader.read();
      if (done) {
        parser.push(decoder.decode(), consume);
        break;
      }
      watchdog();
      parser.push(decoder.decode(value, { stream: true }), consume);
    }
    if (!terminal)
      throw new Error(
        "Mất kết nối trước khi phản hồi hoàn tất. Nội dung đã nhận được giữ lại.",
      );
  } catch (error) {
    if (timedOut)
      throw new Error(
        "Không nhận được dữ liệu trong 30 giây. Hãy thử lại khi sẵn sàng.",
      );
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    unsubscribe();
    lifetime?.release();
    if (reader) {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
}

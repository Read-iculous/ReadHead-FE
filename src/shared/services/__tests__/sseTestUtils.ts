import { vi } from "vitest";

/** Test-only SSE Response mock whose body replays `chunks` then stays open or ends. */
export type QueuedSseStream = {
  response: Response;
  /** Push more bytes onto the open stream (heartbeats). */
  send: (bytes: Uint8Array) => void;
  cancelSpy: ReturnType<typeof vi.fn>;
};

export function sseResponse(
  chunks: Uint8Array[],
  opts: { hangOpen?: boolean } = {},
): QueuedSseStream {
  const cancelSpy = vi.fn();
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      for (const chunk of chunks) controller.enqueue(chunk);
      if (!opts.hangOpen) controller.close();
    },
    cancel() {
      cancelSpy();
    },
  });
  return {
    response: new Response(stream, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    }),
    send: (bytes) => controllerRef?.enqueue(bytes),
    cancelSpy,
  };
}

export function frame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export const encoder = new TextEncoder();

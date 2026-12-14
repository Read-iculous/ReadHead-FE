/**
 * Background API proxy (extension-backend-contract.md: "content script không
 * tự gọi backend").
 *
 * Chrome 85+ enforces the HOST PAGE's CORS policy on content-script fetches —
 * the `host_permissions` exemption only covers extension-origin contexts
 * (verified 2026-12-10 on real Chrome: a content-script fetch to the backend
 * fails preflight on every site). The worker executes such requests from its
 * CORS-exempt `chrome-extension://` origin instead.
 *
 * Trust boundary: handlers only serve senders belonging to THIS extension
 * (`sender.id` check) — a hostile page cannot reach this code path. No
 * credentials flow through the proxy: the extension is X-User-ID-only
 * (ADR-17) and the header is built by the calling context.
 *
 * SSE uses a Port ("sse-proxy") instead of one-shot messages: every streamed
 * chunk is a port message, which keeps the MV3 worker's idle timer reset for
 * the duration of the generation.
 */
interface ProxySpec {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
}

export interface ProxyResult {
  status: number;
  bodyText: string;
  retryAfter: string | null;
  requestId: string | null;
}

/** Execute one JSON API request on behalf of a content script. */
export async function proxyApi(spec: ProxySpec): Promise<ProxyResult> {
  const response = await fetch(spec.url, {
    method: spec.method,
    headers: spec.headers,
    body: spec.body,
    credentials: "omit",
  });
  return {
    status: response.status,
    bodyText: response.status === 204 ? "" : await response.text(),
    retryAfter: response.headers.get("Retry-After"),
    requestId: response.headers.get("X-Request-ID"),
  };
}

/**
 * Stream `POST /ai/stream` into `port` ("sse-proxy" protocol):
 *   → { status, contentType, retryAfter?, requestId? }   handshake
 *   → { chunk: Uint8Array }*                             body bytes
 *   → { done: true } | { error: string }                 termination
 * The port disconnecting (page closed, caller aborted) cancels the fetch.
 */
export function registerSseProxy(): void {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== "sse-proxy") return;
    const controller = new AbortController();

    port.onMessage.addListener((raw: unknown) => {
      if (!raw || typeof raw !== "object" || typeof (raw as ProxySpec).url !== "string") {
        return;
      }
      const spec = raw as ProxySpec;
      void (async () => {
        try {
          const response = await fetch(spec.url, {
            method: spec.method ?? "POST",
            headers: spec.headers,
            body: spec.body,
            credentials: "omit",
            signal: controller.signal,
          });
          if (!response.ok) {
            const errorText = await response.text();
            port.postMessage({
              status: response.status,
              contentType: response.headers.get("Content-Type"),
              retryAfter: response.headers.get("Retry-After"),
              requestId: response.headers.get("X-Request-ID"),
            });
            port.postMessage({ chunk: Array.from(new TextEncoder().encode(errorText)) });
            port.postMessage({ done: true });
            return;
          }
          port.postMessage({
            status: response.status,
            contentType: response.headers.get("Content-Type"),
            retryAfter: response.headers.get("Retry-After"),
            requestId: response.headers.get("X-Request-ID"),
          });
          if (!response.ok || !response.body) {
            port.postMessage({ done: true });
            return;
          }
          const reader = response.body.getReader();
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            // Port messaging JSON-serializes: typed arrays lose their type
            // (Uint8Array → plain index object), so send a plain number array
            // and rebuild on the receiving side.
            port.postMessage({ chunk: Array.from(value) });
          }
          port.postMessage({ done: true });
        } catch (error) {
          if (!controller.signal.aborted) {
            port.postMessage({ error: error instanceof Error ? error.message : String(error) });
          }
        }
      })();
    });

    port.onDisconnect.addListener(() => controller.abort());
  });
}

# SSE Streaming Protocol — ReadHead-FE

> **Luồng hiện tại (2026-12-07): extension và backend local dùng `X-User-ID` mặc định, không login/Bearer/refresh.** Khi flag `DEV_USER_ID_AUTH_ENABLED=true`, backend không fallback JWT và không đăng ký `/auth/*`; có 49 API hoạt động. Tài liệu 58 API và các mô tả JWT/OAuth bên dưới bao gồm contract legacy, chỉ bật lại khi flag false + restart. User ID phải tồn tại/active; mode này chỉ dùng ở development. Xem [quickstart](../development/extension-quickstart.md).


> Checked against backend `0de3e85` (BE-35) on 2026-12-07. See the [extension integration contract](extension-backend-contract.md#6-request-ai-tab-binding-và-sse) for the complete request and event field shapes.

## 1. Overview
ReadHead-FE receives AI completions via Server-Sent Events (SSE) from `POST /api/v1/ai/stream`.
Because native `EventSource` in web browsers only supports `GET` requests without request body, ReadHead-FE implements an SSE reader using `window.fetch` + `response.body.getReader()`.

> [!IMPORTANT]
> **Manifest V3 Execution Context**: The SSE stream connection is opened directly from the active UI document context (Side Panel `sidepanel.tsx`), **never** through the Background Service Worker (`background.ts`). The Action Popup does **not** open SSE streams (it has no composer — it only shows quick status/toggles and hands off to the Side Panel). Opening the stream from the UI document guarantees uninterrupted streaming for long AI generations (> 30s), completely avoiding Manifest V3 idle service worker termination.

---

## 2. Event Types & Payloads

The backend emits typed SSE events separated by double newlines (`\n\n`):

### `event: start`
Emitted immediately upon initiating the stream, providing session identifiers.
```
event: start
data: {"conversation_id": "conv-uuid", "message_id": "msg-uuid"}
```

### `event: token`
Emitted repeatedly as the model generates text.
```
event: token
data: {"content": "Machine ", "index": 0}

event: token
data: {"content": "learning ", "index": 1}
```

### `event: citation`
Emitted after token generation by checking citation IDs against backend source paragraphs. This validates references, not semantic correctness or DOM locations.
```
event: citation
data: {"source_id": "p-14", "text_snippet": "Neural networks process data in layers", "is_grounded": true, "confidence": null}
```

> [!NOTE]
> **`confidence` is nullable**: the current attribution implementation always emits null; do not invent a score. When `confidence` is `null`, citation pills must render without a confidence percentage — never display "0%" or assume a default value.

### `event: done`
Signals normal stream completion with grounding metadata (ADR-08).
```
event: done
data: {"message_id": "msg-uuid", "finish_reason": "stop", "total_tokens": null, "input_tokens": null, "output_tokens": null, "provider": "gemini", "model": "gemini-3.5-flash-lite", "is_grounded": true, "uncertainty_flag": false, "grounding_notes": "Source references validated; semantic correctness is not independently verified"}
```

> [!NOTE]
> **Token usage fields are nullable**: `total_tokens`, `input_tokens`, and `output_tokens` are `null` whenever the upstream provider does not return usage metadata, or when the stream is cancelled midway (client abort or interruption). The client UI must render token counters only when the values are non-null — never assume a numeric value.

> [!IMPORTANT]
> **`finish_reason: "length"` (truncated generation)**: when the provider stops because the max-token budget was exhausted, the `done` event carries `finish_reason: "length"` instead of `"stop"`. The UI must then render an **incomplete notice** (e.g. an amber inline banner: *"This response was cut off before completion."*) below the message, and honor the `uncertainty_flag` exactly as for normal completions. **Do not auto-retry** — the user decides whether to regenerate. This `uncertainty_flag` is a done-event metadata field and is **completely distinct** from the literal `[UNCERTAIN]` markers that may appear inside the streamed text itself (see §4 rendering rules).

### `event: error`
Emitted if an upstream AI provider, key, or quota fault occurs.
```
event: error
data: {"code": "UPSTREAM_QUOTA_EXCEEDED", "detail": "Your Gemini API quota has been exhausted. Check Google AI Studio."}
```

**Error Code → UI Mapping**:
| `code` | Required UI Response |
|---|---|
| `UPSTREAM_KEY_INVALID` | Banner: *"API key invalid for {provider} → Open Settings"*, with a deep link to the BYOK vault and a suggestion to switch provider (`FR-KEY-05`) |
| `UPSTREAM_QUOTA_EXCEEDED` | Banner explaining quota exhaustion for the active provider, with a link to Settings |
| `NO_ACTIVE_API_KEY` | Badge: *"No active API key"* with a link to Settings (`default_provider` was reset) |
| `UPSTREAM_AI_ERROR` (HTTP `502`) | Error state on the message bubble: *"The AI provider returned an error. Please try again."* with a manual Retry button; already-streamed partial text is preserved |
| `UPSTREAM_AI_TIMEOUT` (HTTP `504`) | Error state: *"The AI provider took too long to respond."* with a manual Retry button; no auto-retry, partial text preserved |
| `PERSISTENCE_FAILED` (HTTP `500`) | The backend failed to atomically commit the message. Label the turn **"Not saved"** and keep the full streamed text visible with a **Copy button** — the client must let the user rescue the content because the backend does not hold it. Offer a manual Retry that starts a fresh stream |
| `409 CONVERSATION_BUSY` | Centered modal: *"This conversation is currently streaming in another tab. Please wait for it to finish or switch to that tab."* (single "Got it" action). No retry button — re-sending would hit the same lock |
| `USER_SUSPENDED` (mid-stream) | Abort rendering, show a session-terminated state (*"Your session has ended. Please sign in again."*), purge local tokens and redirect to `/login` — identical to the standard 401 purge path (`technical/auth-flow.md`) |
| `UNAUTHORIZED` (mid-stream session revocation) | **Legacy JWT mode only** — in User-ID mode there are no sessions to revoke, so the FE only ever sees `USER_SUSPENDED` mid-stream. In JWT mode the user's session can be revoked while the stream is open (logout/rotation on another device → `revoked_sessions:{sid}` marker; BE terminates **that session's** stream with `UNAUTHORIZED`, distinct from `USER_SUSPENDED`, which terminates **all** streams of the account). Same handling: abort rendering, session-terminated state (*"Your session has ended. Please sign in again."*), purge local tokens, redirect to `/login` — never attempt a mid-stream refresh |

---

## 3. Client Implementation Pattern (`src/shared/services/sseStreamReader.ts`)

> The reader below is a minimal framing sketch, **not a production-ready implementation**. It does not implement CRLF normalization, multi-line data, content-type validation, terminal-state tracking, idle watchdog or reader cleanup. Implement those requirements from the extension contract before use.

```ts
export async function readSSEStream(
  url: string,
  payload: StreamPayload,
  token: string,
  callbacks: {
    onStart: (meta: { conversation_id: string; message_id: string }) => void;
    onToken: (chunk: string) => void;
    onCitation: (citation: Citation) => void;
    onError: (err: { code: string; detail: string }) => void;
    onDone: (meta: StreamDoneMeta) => void;
  },
  abortSignal?: AbortSignal
) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify(payload),
    signal: abortSignal
  });

  if (!response.ok || !response.body) {
    const errorBody = await response.json().catch(() => ({}));
    throw new Error(errorBody.detail || 'Failed to start AI stream');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop() || ''; // Keep partial chunk in buffer

    for (const rawEvent of events) {
      if (!rawEvent.trim()) continue;
      const lines = rawEvent.split('\n');
      let eventType = 'token';
      let dataStr = '';

      for (const line of lines) {
        if (line.startsWith('event: ')) eventType = line.substring(7).trim();
        if (line.startsWith('data: ')) dataStr = line.substring(6).trim();
      }

      if (!dataStr) continue;
      const parsed = JSON.parse(dataStr);

      if (eventType === 'start') callbacks.onStart(parsed);
      else if (eventType === 'token') callbacks.onToken(parsed.content);
      else if (eventType === 'citation') callbacks.onCitation(parsed);
      else if (eventType === 'done') callbacks.onDone(parsed);
      else if (eventType === 'error') callbacks.onError(parsed);
    }
  }
}
```

## 4. Connection Interruption & Error Policy
- **Stream Termination on Error**: Upon receiving `event: error`, the reader terminates immediately. The backend **never** emits `event: done` following an error.
- **Client-Side Abort (Stop / Panel Close / Source Tab Close)**: When the user cancels via `AbortController`, tokens already rendered in the Side Panel are kept intact in the conversation timeline with an `interrupted` badge and an inline "Retry" button. The client preserves visible partial text; normal-mode server persistence is best-effort, while private output is not persisted. Switching tabs alone keeps the originating stream running (ADR-15).
- **Auth at Handshake Only**: The stream is authenticated exclusively via the `Authorization: Bearer` header on the initial `fetch` handshake. There is **no mid-stream token re-validation**: if the 15-minute access token expires while a stream is open, the backend keeps the stream running to completion. The SSE fetch bypasses the Axios response interceptor entirely (see `technical/auth-flow.md` §5); the client must never inject refreshed tokens into an already-open stream.
- **Dangling Markdown at Stream Stop**: When a stream stops mid-token (error, abort, silent disconnect, or `finish_reason: "length"`), the accumulated text may end inside an unfinished construct. Rendering rule: an **unclosed code fence** (```), **unclosed inline math / display math delimiter** (`$` / `$$`), or any other unterminated KaTeX construct is rendered **as-is** (literal backticks/dollar signs) with the typing cursor still attached — never auto-closed into a fake code block or half-rendered formula. Only when the stream reaches `done` (normal or `length`) may the renderer finalize; a `done` with unclosed fences still renders the fence literally (the backend does not patch content).

---

## 5. Concurrency & Rate Limiting Guardrails
- **Max Active Streams**: The client and server enforce a maximum of **2 active concurrent SSE streams** per user. Initiating a 3rd stream returns `429 STREAM_CONCURRENCY_EXCEEDED`.
- **Handshake Rate Limit**: the handshake shares the **AI bucket** (`AI_REQUESTS_PER_MINUTE`, **30 requests/minute**) with the other generation endpoints (`/ai/check-sensitive`, `/ai/proactive-suggest`, `/quiz/generate`) — it is not the slowapi general bucket. Streaming individual tokens does not deplete request quota. Exceeding the bucket returns `429 RATE_LIMIT_EXCEEDED` with a `Retry-After` header.
- **Client-side PDF Extraction**: For PDF documents, the client extracts clean text locally — the pdfExtractor runs **inside the Side Panel** (content scripts do not execute in Chrome's PDF viewer) using `pdfjs-dist` (max 100 KB), triggered by the "ReadHead: extract PDF text" context menu (FE-08) — and sends `content_type: "pdf_text"`. Binary PDF files are never uploaded to the backend.

---

## 6. Silent Disconnect
A **silent disconnect** occurs when the TCP connection dies without the client receiving either an `event: error` or an `event: done` — e.g. the socket is killed abruptly, the network drops mid-stream, a laptop sleeps, or an intermediary proxy times out. The reader loop simply ends (`reader.read()` resolves with `done: true`) with no terminal event.

Required client behavior:
1. **Detect**: when the stream body ends without a `done`/`error` event having been dispatched, classify the turn as *silently disconnected* — this is neither a completed response nor a server-reported error.
2. **Mark interrupted**: keep the partial text received so far in the conversation timeline, flagged with the **interrupted badge** (same badge as client-side abort) and a neutral note: *"Connection lost before the response finished."*
3. **Offer Retry**: render an inline **Retry button** on the interrupted message (see §7 for retry semantics).
4. **No auto-reconnect**: the client must **never** silently re-open the stream on its own — automatic reconnection would duplicate billing and violate the anti-auto-retry policy (`FR-ERR-04`). Recovery is always an explicit user action.
5. **Offline interplay**: if `navigator.onLine === false` at detection time, additionally surface the standard offline toast; the Retry button stays disabled until connectivity returns.

### 6.1 Idle Watchdog (Silent-Disconnect Detection)
The backend emits a **heartbeat every 8 seconds** during an active stream to keep the connection visibly alive. On the wire this is a standard **SSE comment frame (`: hb`)** per BE `endpoints.md` §5.2: bytes arrive, no `event:` line is sent, and any spec-compliant parser ignores comment lines — the client does not need to parse heartbeat frames, and the idle watchdog (§6.1) resets on every received byte regardless of frame type.

Client requirement (SHALL): maintain an idle timer that is reset on **every byte received**. If **no byte arrives for 30 consecutive seconds**, the client SHALL classify the stream as a **silent disconnect** (§6) — stop waiting, mark the turn interrupted, and offer Retry. The watchdog is a pure client-side timeout: it fires independently of whether the underlying reader is still blocked, and it must not be reset by local activity (UI re-renders, token rendering) — only by network bytes.

---

## 7. Retry Semantics (Re-Stream From Beginning)
The backend exposes **no resume/offset API** — a retry always re-streams the response **from the beginning**:
- Retrying creates a **new assistant message** in the conversation (new `message_id` via a fresh `start` event); the old partial message is **kept intact** with its interrupted badge — the user can compare or simply ignore it.
- The client sends a new request with the same task and valid source snapshot; if the original new-conversation request received `start`, it uses that returned `conversation_id` in normal mode. It goes through the normal `POST /ai/stream` handshake; all admission checks (concurrency limit, rate limit, busy-lock) apply as usual.
- The partial text of the previous attempt is **never** merged, resumed, or appended into the new stream.

---

## 8. Citation Fallback (Source Not On Page)
A citation event references a backend-generated `source_id` (`p-N`) from non-empty source text lines; reduction can renumber them. It is not a DOM selector. Resolve against the request snapshot and `text_snippet`, never the Nth host-page paragraph. If the user has navigated (SPA route change or full navigation) and the element can no longer be found:
- **Disable the citation pill** (non-interactive styling, no click handler).
- Attach a **tooltip**: *"Source no longer on page"*.
- Never remove the pill from the rendered text — it remains as a visual groundness marker; never scroll or highlight a wrong element as a fallback.

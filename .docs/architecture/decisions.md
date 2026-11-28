# Architecture Decisions (ADRs) — ReadHead-FE

## ADR-01: Dual Delivery with Shared Core
- **Context**: The project requires both a Chrome Extension (Manifest V3) for reading assistance and a Web Management Portal for system administration and user analytics.
- **Decision**: Structure `ReadHead-FE` with a shared core (`src/shared/`) housing common UI components, API clients, stores, and TypeScript types, powering two build outputs (`src/extension/` and `src/web/`).
- **Consequence**: Zero code duplication for API contracts and styling, while isolating Chrome-specific APIs from the standard web portal.

## ADR-02: Manifest V3 & Vite Build Engine
- **Context**: Chrome strictly enforces Manifest V3. Bundling must support background service workers, content script CSS isolation, and side panel HTML.
- **Decision**: Use Vite 5+ with `@crxjs/vite-plugin`.
- **Consequence**: Provides instant HMR during development, generates clean Manifest V3 compliant output, and eliminates the legacy webpack configuration overhead.

## ADR-03: Shadow DOM for In-Page Content Script UI
- **Context**: Injected UI elements (floating tooltip, text action bubble) must coexist with arbitrary third-party website stylesheets without style collisions.
- **Decision**: Encapsulate all injected content script UI inside a closed Shadow DOM container (`attachShadow({ mode: 'closed' })`).
- **Consequence**: Guarantees pixel-perfect styling isolated from host CSS resets or overriding styles.

## ADR-04: Zustand for Synchronous UI State + TanStack Query for Server State
- **Context**: Frontend requires both immediate, synchronous state (active tab switching, draft inputs, UI drawer toggles) and robust cached server data (conversations, BYOK keys, user profile).
- **Decision**: Use **Zustand** for lightweight client-side state and **TanStack Query** (React Query v5) for server cache, auto-refetch, and optimistic updates.
- **Consequence**: Clear mental model: Zustand holds client UI state; TanStack Query manages backend server state.

## ADR-05: SSE Streaming via Native Fetch + ReadableStream
- **Context**: Standard `EventSource` only supports `GET` requests and cannot pass custom request body or headers in standard browser APIs. ReadHead-BE expects `POST /api/v1/ai/stream` with a JSON payload and Bearer Authorization header.
- **Decision**: Implement an SSE reader using `window.fetch` and `response.body.getReader()`.
- **Consequence**: Full support for `POST` payloads, custom auth headers, real-time chunk consumption, and clean cancellation via `AbortController`.

## ADR-06: Local-First Heuristic for Proactive Reading Support (Feature G)
- **Context**: User attention monitoring (dwell time, reading pace) could either stream continuous user telemetry to the server or execute locally in the browser.
- **Decision**: Execute monitoring strictly on the client using lightweight heuristics (paragraph dwell timer, scroll delta, readability indices).
- **Consequence**: Zero latency, total user privacy, no server compute waste, and zero risk of streaming sensitive unread page content across the wire.

## ADR-07: Offline-First Mutation Outbox for Synced Entities (Feature J)
- **Context**: Users read and annotate on flaky networks (flights, subways). Naive online-only mutation flows would silently lose highlights, notes and settings changes made while disconnected, and a naive FIFO eviction would discard the oldest queued user work when storage fills.
- **Decision**: Queue every mutation of synced entities (conversations, highlights, settings) in an **IndexedDB outbox** (`sync_outbox`, max 500 items) while offline, preserving submission order. When the outbox is full, adopt a **refuse-to-queue policy** (`FR-SYN-02`): new mutations are rejected at enqueue time with a strong warning banner — **never silently dropped FIFO**. The outbox auto-flushes on network reconnection in batches of 100, re-pushing remaining valid mutations after any batch failure (`409 SYNC_CONFLICT` / `400 INVALID_SYNC_MUTATION` are all-or-nothing server-side).
- **Consequence**: Zero silent data loss offline (FR-SYN-02), deterministic recovery, and a single predictable flush path shared by all surfaces (extension and web); the cost is a bounded outbox that requires user awareness when full.

## ADR-08: Grounding & Uncertainty Metadata Rendering (Feature E, BR-12~14)
- **Context**: The backend decorates stream completion with source-grounding attributes (`is_grounded`, `grounding_notes`, `uncertainty_flag`, nullable `confidence`) per BE ADR-008. The client must surface these honestly without fabricating certainty or breaking on missing values.
- **Decision**: Render grounding metadata verbatim from the `done` event: citation pills anchored to page DOM sources, an on-page vs. external-knowledge badge derived from `is_grounded`, the uncertainty treatment whenever `uncertainty_flag` is true, and grounding notes as a visible attribution line. `confidence` is **nullable** — when null, pills render without a percentage (never "0%"). When a cited source is no longer on the page (SPA navigation), the pill is disabled with a "Source no longer on page" tooltip but never removed or re-anchored to a wrong element.
- **Consequence**: Trustworthy, transparent AI answers with zero fabricated confidence; the client never invents grounding data the provider did not supply.

## ADR-09: SSE Streaming Executes in UI Document Contexts, Not the MV3 Service Worker
- **Context**: Manifest V3 background service workers are terminated after ~30 seconds of inactivity. Routing long AI streams (> 30s) through the service worker risks mid-generation termination of the connection and loss of the in-flight response, and `EventSource` cannot carry POST bodies or custom auth headers anyway (ADR-05).
- **Decision**: Open every SSE connection (`POST /api/v1/ai/stream`) directly from a **UI document context** — the Side Panel (`sidepanel.tsx`) or Action Popup (`popup.tsx`) — never through the background service worker. The service worker handles lifecycle/messaging only.
- **Consequence**: Streams live as long as their UI document, completely avoiding MV3 idle-worker termination; cancellation and partial-output preservation stay in the same context that renders them; the trade-off is that closing the panel is treated as a client abort (partial text preserved, retry offered).

## ADR-10: Non-Destructive, Reversible DOM Accessibility Rendering (Feature B, NFR-ACC)
- **Context**: In-page typography enhancement (OpenDyslexic, Bionic Reading) mutates host page DOMs that are frequently managed by React/Vue virtual-DOM reconcilers; naive node replacement crashes host SPAs (`removeChild` errors) and must be instantly reversible.
- **Decision**: Apply accessibility modifiers **without altering element-tree topology**: operate strictly on text nodes, inject stylesheets/fonts rather than swapping elements, and snapshot every original text node in a `WeakMap<Node, string>` so a one-click toggle-off restores pristine DOM in O(N) with no page reload. Canvas/iframe-first pages, banking layouts and Chrome's PDF viewer are skipped entirely.
- **Consequence**: Zero VDOM collisions and zero residual artifacts on disable; the trade-off is accepting that host `!important` rules can win specific properties (surfaced as a subtle note instead of destructive specificity fights).

## ADR-11: Zero Binary Uploads — Client-Side PDF Text Extraction (Feature D)
- **Context**: Users read PDFs in Chrome. Uploading raw PDF binaries to the backend would balloon payloads, create a document-retention privacy surface, and require server-side parsing infrastructure.
- **Decision**: Extract PDF text **entirely client-side** using bundled `pdfjs-dist` (max 100 KB of UTF-8 text), sending only clean text as `content_type: "pdf_text"` in the stream payload. Raw binaries are never uploaded; oversized extractions are truncated with a visible warning chip.
- **Consequence**: Lightweight backend payloads, no server-side document storage or headless rendering, and a hard client-side bound on extraction cost; the trade-off is bundling the `pdf.js` worker (lazily loaded per FE-24) in the extension.

## ADR-12: Tab-Isolated Conversations (Feature D/E, FR-CNT-05~07)
- **Context**: Multiple tabs read different articles simultaneously; chats about Tab A must never leak into Tab B's context, and history cannot be keyed on `page_url` alone (duplicate URLs, cleared history).
- **Decision**: Every tab carries its own client-generated `reading_session_id` (UUIDv4 in tab `sessionStorage`); the Side Panel re-keys its timeline on `chrome.tabs.onActivated` (`key={reading_session_id}`) so switching tabs tears down and rebuilds context; every AI payload includes the active tab's `reading_session_id` and `tab_id`. Attaching an existing conversation to a tab is **always an explicit bind** (`POST /ai/conversations/{id}/bind`) — sync never auto-attaches conversations to tabs (`FR-SYN-08`).
- **Consequence**: Strict per-tab conversation isolation with a single ownership-transfer mechanism (explicit bind, with `409 CONVERSATION_BUSY` / `400 TAB_CONTEXT_MISMATCH` as the failure contract); stale-context races are guarded by an active-tab request ID.

## ADR-13: Explicit User-Decision Conflict Resolution for Sync (Feature J, FR-SYN-05)
- **Context**: BE optimistic concurrency (BE ADR-007) rejects conflicting mutations with `409 SYNC_CONFLICT` carrying `server_record` and versions. The client could auto-resolve (last-write-wins), but that silently overwrites either local or remote user work.
- **Decision**: On any `409 SYNC_CONFLICT`, pause the sync queue and surface a **side-by-side visual diff modal** (`ConflictResolverModal`) where the user explicitly chooses *Keep Local Changes* (force-override with bumped version) or *Accept Cloud Version*. Resolution is **tombstone-aware**: `server_record.is_deleted: true` defaults to *Discard local changes* (with a *Recreate on server* option) — deleted rows are never silently resurrected, and pushed edits against them are never silently re-applied. Batch failures resolve one mutation, then re-push only the remainder.
- **Consequence**: Zero silent data overwrites or drops (`FR-SYN-05`, `FR-SYN-02`) — every conflict is a conscious user decision; the cost is a mandatory modal in the sync loop, kept rare by field-level cursored pulls.

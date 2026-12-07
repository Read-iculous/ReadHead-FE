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
- **Amendment (2026-11-29)**: the Action Popup **no longer opens SSE streams** — with the toolbar click bound to the Popup (product decision, `ui/extension-surfaces.md` §1), the Popup has no composer and only shows quick status/toggles, handing off to the Side Panel. SSE connections open in the **Side Panel only** (plus the Web Portal's own chat surface, if any).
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

## ADR-14: Per-Request Privacy Override With Audit Log (Feature H, SRS FR-SEC-07 amended 2026-11-29)
- **Context**: The mixed-sensitivity block policy (FR-SEC-06, BE ADR-021) blocks sensitive content all-or-nothing, but hard-blocking every blocked request leaves users stranded when the "sensitive" content is their own text (e.g. a note containing their credentials in a quiz prompt). Earlier docs (the user-validation plan) assumed no override path existed; BE ADR-021 / ISSUE-041 amended FR-SEC-07 (2026-11-29) to add one.
- **Decision**: The block/override modal (Feature H) offers a **per-request override** — *"Override & Send Anyway"* — which sets `bypass_protection: true` on that single request only. Every override is **written to the server-side audit log** (BE, ISSUE-041). The override requires **explicit confirmation after a strong warning**; requests are **never auto-sent**, and the mixed-content block-all policy itself is unchanged — there is still **no partial-allow** of a request containing sensitive content. The per-request override does **not** apply to privacy-blacklisted domains (`DOMAIN_BLOCKED_BY_PRIVACY` has no inline override).
- **Consequence**: Users are never trapped by their own content while the default-protect posture stays intact; the trade-off is a permanent audit trail of every override, which the FE must treat as expected behavior (no client-side hiding of the override action), superseding the earlier "no one-click override" note in `development/user-validation-plan.md`.

## ADR-15: Mid-Stream Tab Switch Continues the Stream (Feature D/E, Tab Isolation)
- **Context**: ADR-12 re-keys the Side Panel when the active tab changes. Naive re-key implementations would abort the in-flight stream of the previous tab, destroying a billed, in-progress generation the user still expects.
- **Decision**: Switching tabs **never aborts a running stream**. The stream reader lives in a **panel-level controller**, independent of the per-tab chat view; it keeps rendering tokens into the **originating tab's conversation** while the panel shows a **"streaming in background tab" badge**. Switching back to the originating tab reveals the progressing answer. Cancellation happens **only when the user explicitly presses Stop** (ADR-12's re-key tears down UI views, not streams). If the originating tab closes mid-stream, the stream completes but citations fall back to the disabled *"Source no longer on page"* state (ADR-08, `api/sse-streaming.md` §8).
- **Consequence**: No silent loss of in-flight generations and honest tab isolation (the answer belongs to the tab that asked for it); the cost is a background-stream badge and lifecycle accounting for up to 2 concurrent panel-level streams.

## ADR-16: Sync Single-Writer Election (Feature J, Multi-Context MV3)
- **Context**: The Side Panel, Options page, popup and the Web Dashboard tab can each run the `syncClient`/outbox concurrently. MV3 provides no single-owner guarantee across contexts, so parallel flushes double-pull, double-push the same mutations, and interleave cursor advances.
- **Decision**: Enforce a **single-writer discipline** per delivery target: extension contexts (Side Panel, Options, popup, service worker) coordinate through the **Web Locks API** (`navigator.locks`), while web-portal contexts elect a leader through a **BroadcastChannel**. Only the lock/leader holder flushes the outbox and advances the sync cursor; all other surfaces queue mutations locally and rely on the leader.
- **Consequence**: Deterministic, race-free pull/push with exactly one cursor holder and no duplicate pushes (spurious `409 SYNC_CONFLICT` storms disappear); the trade-off is a leadership handover path when the leader context dies (lock release / channel absence) that the next flush request must re-acquire.


## ADR-17: User-ID-only identity for the initial local extension (2026-12-05)

- **Owner instruction**: after first dropping refresh-token handling, the owner requested sending the user ID directly and removing auth from the basic extension. This supersedes auth-gate/JWT client work for this local implementation.
- **Decision**: extension connects using an existing user UUID, sends `X-User-ID` to the configured backend, and stores only this identity in trusted `chrome.storage.session`. No access/refresh token is obtained, stored, refreshed or sent. Backend adds an opt-in `DEV_USER_ID_AUTH_ENABLED` flag, valid only in development; default JWT behavior stays available for other deployments.
- **Admission**: UUID must exist, account must be active; locked AI/quiz admission rechecks the current user without inventing a JWT/AuthSession. No schema change. A local CLI provisions a development user/settings.
- **Consequence**: anyone knowing a UUID can impersonate that user in this mode. Use only a loopback development server. The extension's “Đổi User ID” disconnects locally and purges in-memory workspace; it is not JWT logout/revocation. React Query caches are keyed by identity and cleared on switching.
- **Scope**: Chrome/Chromium >=116 is the basic build target because it uses `sidePanel.open()`. One extension artifact is built; the dual-target web build remains planned.

## ADR-18: Client-Side ONNX Gaze Tracking Inside the Extension (Feature: Gaze-Adaptive Assistance, 2026-12-05)
- **Context**: Owner requested camera-based adaptive reading assistance (detect difficult paragraphs from eye gaze, offer manual AI re-explanation). Reference implementation GazeMap is Python/PyTorch desktop; options were (a) local Python companion app + WebSocket, (b) port the model to ONNX and run fully in-browser, (c) server-side processing. (c) violates ADR-06 privacy principles (frames must never leave the device); (a) ships fastest but forces users to install Python (~100MB model download) and blocks Chrome Web Store distribution.
- **Decision**: Run gaze estimation **client-side inside the extension**: export the small CNN (2 conv layers, ~500KB weights) to ONNX, execute via `onnxruntime-web` (WASM, WebGPU when available) in an **offscreen document** (the MV3 context that legally owns `getUserMedia`; service workers cannot). Face landmarks + 3D head pose via the official `@mediapipe/tasks-vision` FaceLandmarker. The MPIIGaze eye-image preprocessing pipeline must be ported 1:1 from Python to TypeScript — this is the critical-path risk, so **GZ-001 is a mandatory go/no-go spike** (MAE delta ≤ 1.0° vs Python on ≥500 synced frames). If the spike fails, fall back to plan B (local companion app) with a new ADR. Gaze data stays local: raw frames never leave memory, only `(x, y, ts)` samples cross contexts, suggestions are always user-initiated (never auto-AI), and the feature is off by default behind an explicit consent gate. GazeMap **code** is Apache-2.0 (keep NOTICE); GazeMap **trained models are CC BY-NC-SA 4.0 (non-commercial)** — acceptable for this academic project, flagged in `knowledge/constraints.md`.
- **Consequence**: Zero-install user experience (extension-only), full offline inference, no new backend requirements (`/ai/stream` already suffices). Costs: porting/verifying preprocessing is genuine engineering work; on-screen accuracy is ~1.9cm (paragraph-level, never word-level — detectors must use statistical windows, not single points); calibration is per-sitting-position and invalidated by screen-signature changes; WASM inference adds ~15–30ms/frame CPU load in the offscreen document.

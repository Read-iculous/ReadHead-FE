# Frontend implementation status

> [!WARNING]
> **REBUILD BASELINE (2026-12-07)**: the repository was reset — `src/` and `package.json` are **deleted**; the build described below exists only on branch `backup/e84a7e7-truoc-khi-dap`. Everything in the "Delivered" table is a **previous-build behavior description used as the porting checklist for the rebuild** — re-verify each item after porting, do not treat it as current state. Contracts are synced to backend `0de3e85` (BE-35).

> [!NOTE]
> **FE-01 scaffold rebuilt (2026-12-07, branch `feat/fe01-scaffold`, commit `be97f5c`)**: `package.json` + dual-build pipeline + MV3 manifest are live again. Latest-stable toolchain: Vite 8.4.1, CRXJS 3.0.0, ESLint 10.16.0, TS-ESLint 8.74, TypeScript 5.9.3 (TS 7 blocked by typescript-eslint peer `<6.1`; React kept 18.3.1 per AGENTS.md stack). Spec v2 applied at scaffold level: **no Options page** in the manifest (settings live on the web portal), web portal is a **single SPA entry** (`/` = Help Center home, `/login`, `/register`, `/forgot-password`, `/me/*` 7 sub-pages, `/admin` — route skeletons only). `commands.md` command table reflects this scaffold. Everything else in the "Delivered" table below still describes the **previous build** and awaits porting.
>
> **FE-02 design system landed (2026-12-07)**: Tailwind 3.4.19 + `--rh-*` token sheet (light default / dark / high-contrast, bound to both `:root` and `:host`), 9 Radix/Shadcn primitives, Skeleton/EmptyState/ErrorBanner feedback set, ThemeProvider (instant dark/high-contrast re-binding — the residual the previous build never delivered), `shadow-dom.css` compiled `?inline` into the content bundle for FE-07/FE-33. E2E scaffold smoke re-verified 7/7 on Chromium with styled surfaces; CSS is 4.2 KB gzip (< 30 KB AC).
>
> **FE-03 typed API layer landed (2026-12-07)**: contract-parity TypeScript types (`src/shared/types/`), fetch-based typed client (`apiClient.ts` — envelope unwrap, 204 no-parse, `ApiError` with code/field/Retry-After/X-Request-ID, §12 session-end identity purge, ngrok tunnel header, per-profile origin), pluggable X-User-ID identity store (localStorage default; chrome.storage backend with FE-06/FE-25), UTF-8 byte-limit utils. JWT lifecycle (Bearer/refresh/OAuth) intentionally NOT implemented per the FE-03 legacy-auth annotation. 37/37 tests incl. §12 error-mapping suite.
>
> **FE-04 SSE streaming engine landed (2026-12-07)**: native-fetch SSE engine (`sseStreamReader.ts`) + React lifecycle hook (`useAIStream.ts`) — typed start/token/citation/done/error dispatch, split-UTF-8/CRLF/multi-line-safe parser, 30s idle watchdog reset by every byte (incl. heartbeat comments), EOF/timeout → `StreamInterruptedError` with partial text preserved (user Retry only, never auto-reconnect), max-2 client concurrency guard (rejects the 3rd stream before handshake), duplicate-submit-guarded hook with stop-preserves-partial. UI document contexts only (never the MV3 service worker). 19 new tests; full suite 56/56.
>
> **FE-05 state + storage layer landed (2026-12-07)**: Zustand 5.1.0 (`useAuthStore` / `useSettingsStore` / `useTabContextStore`) + unified `KvStorage` adapter (chrome.storage.local ↔ localStorage, identical behavior AC, quota-fail evicts `readhead.article.*` then retries once). Auth Gate enforced at store level: signed-out `hydrate()` is a no-op and `update()` throws `AuthRequiredError` — no pre-login editing path; post-login hydrate is cache-first (`readhead_settings`) then server revalidation. Identity key normalized to `readhead_auth`; tab context persists draft + article for update survival (selection stays ephemeral). 18 new tests; full suite 74/74.
>
> **FE-06 background worker landed (2026-12-07)**: stateless MV3 service worker (3.6 KB, zero in-memory cross-turn state) — typed message bus (`src/shared/types/messages.ts` union + type guard + Result envelope; guarded `sendMessage`/`sendToTab` map "Extension context invalidated" to `ExtensionContextInvalidatedError`), tab tracker broadcasting `TAB_CONTEXT_SWITCHED` (active tab in `chrome.storage.session`), install/update programmatic re-injection into http(s) tabs (chrome://, edge://, about:blank skipped), context menu + `Ctrl+Shift+Y` Side Panel openers (Spec v2: popup has no panel button), `readhead-background-sync` alarm placeholder (real sync = FE-31). 23 new tests incl. full chrome.* mock; full suite 97/97.
>
> **FE-07 floating bubble landed (2026-12-07)**: closed-Shadow-DOM overlay (`<readhead-overlay-root>`, `host.shadowRoot === null` for host scripts) + capture-phase SelectionWatcher (editable-field/double-click-single-word/<3-char/whitespace filters, 10 KB UTF-8 truncation flagged with a warning chip, listener dispose) + 5-chip FloatingActionMenu (Explain/Summarize/Translate/Ask AI/Highlight, 8px-above with viewport clamp + vertical flip, Tab focus trap, Escape dismiss restoring focus, Alt+R / Ctrl+Shift+E hotkeys that yield to host bindings). Chips dispatch `READHEAD_ACTION` (+ `GET_TAB_INFO` echo for the originating tabId). Per the rebuild matrix: FE-33 will re-route Explain/Summarize/Translate as in-page toasts — only "Ask AI" opens the chat surface. Highlight chip is inert until FE-19. 19 new tests; content bundle 27 KB (7.9 KB gzip); full suite 116/116.
>
> **FE-08 extractor + SPA interceptor landed (2026-12-07, PDF slice excluded per owner)**: `DOMExtractor.ts` — Readability on a cloned DOM (host tree never mutated), tiered fallback (readability → densest-container scan → protected-page guidance under 150 chars), text capped at the 102,400-byte `page_content` budget; `spaInterceptor.ts` — pushState/replaceState hooks with pristine restore, popstate/hashchange, `<title>` observer, 250ms debounced URL-change dedup; content wiring auto-re-extracts on navigation, broadcasts `PAGE_CONTENT_EXTRACTED`, answers `EXTRACT_PAGE_CONTENT` from the panel. **PDF ingestion (pdfjs context-menu flow) is NOT shipped — excluded by the owner in the rebuild matrix**; `pdfjs-dist` was installed and uninstalled during the task, 14 PDF tests removed with the slice. 28 new tests kept; full suite 130/130.
>
> **FE-09 accessibility renderer landed (2026-12-07 — the matrix's FALLBACK path; FE-40 pretext spike decides the primary)**: `AccessibilityRenderer.ts` — VDOM-safe bionic bolding (original Text node stays in the tree emptied + one wrapper span INSERTED after it; host nodes are never removed/replaced, so React refs stay valid — the old build's `replaceWith(span)` topology crash is gone), 40% fixation, `WeakMap` O(N) restore + `data-rh-bionic-rest` self-heal for extension-update orphans, design-system line-height presets only (1.5/1.75/2.0), no color/background injection, overflow guard with per-container skip, incremental > 10k words (IntersectionObserver + requestIdleCallback), canvas/iframe-first + blacklist gates. **Local-first prefs** (`accessibilityPrefs.ts`, key `readhead_accessibility`): toggles apply in every open tab via `chrome.storage.onChanged` with zero BE dependency — fixes the old build's "nothing changes" symptom (its BE-driven flow silently no-oped when signed out / BE down); `useSettingsStore` mirrors the server profile → local on hydrate/PATCH. OpenDyslexic woff2 101KB via `web_accessible_resources`. Popup toggle UI = FE-41. 29 new tests; full suite 159/159; content bundle 72KB (22.9KB gzip). The "Delivered" table below still describes the **previous build**.

Updated: 2026-12-06. Chrome/Chromium Manifest V3 extension plus a separately built local Web Portal/help site. Light theme; Vietnamese/English interfaces. Identity follows the owner's X-User-ID decision; no JWT, OAuth or refresh token was added. This describes implemented behavior, not a public-production release.

## Planned, not implemented: gaze-adaptive assistance (2026-12-05)

Camera-based difficult-paragraph detection (client-side ONNX gaze, ADR-18) is **specified only** — see the [feature spec](../features/gaze-adaptive-assistance.md) and [GZ-001..009 tasks](../features/gaze-adaptive-tasks.md). No gaze code exists in `src/`. The insight/reporting-to-backend extension of this feature is deferred and out of MVP scope.

## Delivered in previous build — re-verify after rebuild

| Area | Behavior |
|---|---|
| Popup/onboarding | Device power switch, named independent profiles, configurable backend, explicit recovery ID, persistent trusted-context identity, provider/health status |
| Reading | Web article extraction and selection; explain, summarize, translate, simplify/chat; fail-closed sensitive-content preflight and explicit one-request override; SSE, stop, copy, grounding/uncertainty notices, feedback |
| Context isolation | Separate tab/session/privacy workspaces; streams stay with their source tab. Selecting text in an HTTP(S) iframe chooses that frame as the reading source. Top-level and frame domains are both checked. Sandboxed/unsupported frames may remain unavailable |
| Draft recovery | Debounced local IndexedDB prompt/partial-response snapshots, keyed by hashed article URL within backend/profile/session scope. Recovery survives new tab IDs/browser restart and never binds a conversation or sends AI automatically. Up to 50 entries/type, 30 days, recent 20 turns, bounded transcript size; private/incognito content is not persisted |
| Quiz | Generate, answer all questions, submit once, review explanations, history and detail/resume. Non-private unfinished quizzes/answers recover locally. Before submission, the server is checked for an existing completed attempt; no automatic resubmission |
| Library | Search/paginate conversations, messages, visits and highlights; rename/delete, notes/colors, explicit conversation bind; cached non-private read-only lists available offline |
| In-page tools | Reversible typography, local dwell hints with opt-in/idle/privacy gates, SPA DOM observation, CSS highlights, note/color/delete editor. Literal whitespace-normalized anchors support multiple text nodes; ambiguous or missing matches fail closed |
| Citations | Preview and reveal on the captured source tab/frame/URL. Provider p-N identifiers are never treated as DOM paragraph indexes. A citation is not independent semantic verification |
| Reading time | Local visible-article/idle-limited counter; top-level visits of at least 10 seconds are recorded on page exit/navigation when enabled and permitted. Manual save remains available. Uncertain visit writes are not replayed; browser termination can lose an unflushed interval |
| Offline sync | Durable ordered IndexedDB queue for conversation/highlight update/delete and settings update; 500-item refusal limit, one unresolved edit/entity, Web Locks writer coordination, online/startup/minute alarm flush. AI, quiz generation/submission, explicit highlight creation and bulk deletes are never queued |
| Conflicts | Queue stops on conflicts/ambiguous writes, showing local/cloud values. Inspect current cloud record, explicitly keep local with fresh version or discard local. Cloud tombstones cannot be overwritten or silently recreated |
| Pull sync | Owner-bound durable opaque cursor, paged pulls, checkpoint after complete pull, one 410 reset/full resync preserving outbox |
| Settings | Server BYOK vault, provider/model (**BE-34: `custom` provider with `base_url`, `POST /api-keys/test` probe, no model whitelist — any-model input**), independent interface and translation languages, accessibility, privacy, blacklist, personalization consent, **support profile (BE-35: persona + dwell/gaze assist toggles in the AI & language section)**, account/export/delete, conditional admin telemetry/moderation/feedback/audit |
| Language/math | Bundled i18next vi/en resources; reactive runtime switch, localized manifest/content actions; local remark-math/KaTeX fonts, untrusted HTML disabled and KaTeX trust=false |
| Web Portal | `/portal/`: overview, library, settings/account and role-gated admin using shared components; profile connection persists in this web origin. No web article extraction/chat or automatic binding. `/help/`: searchable vi/en installation/BYOK/privacy/offline/troubleshooting guides |
| Tunnel compatibility | API/health/SSE add ngrok's documented browser-warning header only for ngrok subdomains; backend CORS accepts that header. No tunnel is opened automatically |

## Privacy and operational boundaries

- Keys are encrypted only in the backend vault; no raw BYOK keys in local recovery/cache/outbox or packages.
- Disconnect purges the session's local data and leaves a revocation marker so late asynchronous writes cannot repopulate it. Network results are checked against the active identity.
- Privacy mode keeps new chat/quiz work in memory. Explicitly saved notes remain persistent by user action. Non-private older history may still be viewed.
- Offline caches are snapshots, not proof of current server state. A failed privacy preflight always blocks AI; reconnect never replays an AI request.
- Reading-time/dwell are heuristics, not eye tracking or a measurement of comprehension.
- Public hosting, Chrome Web Store publication and ML were deferred by the owner. PDF/OCR is excluded. X-User-ID mode is development-only; knowing an ID permits acting as that profile, including using its vaulted provider key. A tunnel does not add identity verification.
- A full WCAG/performance audit, public-production security acceptance and live-provider quality/load campaign have not been completed. Fixture tests do not establish model quality or production capacity.

## Pending — never implemented (carry into rebuild)

- **FE-24** Production bundle optimization, security/perf audit & web store packaging.
- **FE-31** Client error telemetry (`VITE_ENABLE_ANALYTICS`) — no `errorTelemetry` module existed.
- **FE-32** E2E Playwright smoke suite — no `e2e/` directory existed.
- **GZ-001..009** Gaze-adaptive assistance — spec only (above).
- **FE-02 residual**: dark-mode/high-contrast toggle from the design-system AC was not delivered (fixed light theme).
- **FE-08 residual**: PDF text ingestion — excluded by owner decision (not "planned").

## Build and use

> **FE-01 scaffold state (2026-12-07)**: `package.json` + dual-build pipeline are live again on `feat/fe01-scaffold`; commands below run today. Surfaces render scaffold placeholders only — behavior descriptions remain the previous build (backup branch) until ported.

- `npm run build` → `dist-extension/` (load unpacked). *(FE-01 scaffold: verified; old build behavior pending port)*
- `npm run build:web` → `dist-web/` (single SPA entry); `npm run dev:web` / `npm run preview:web` → port 5174. *(FE-01 scaffold: route skeletons per Spec v2)*
- `npm run type-check`, `npm run lint`, `npm test`. *(FE-01 scaffold: verified green)*
- `npm run test:extension` — **E2E scaffold smoke on real Chromium** (Playwright 1.65, bundled `chromium` channel; branded Chrome ≥137 ignores `--load-extension`, so the bundled build is required). Verifies: SW registers as module + reads manifest, extension ID assigned (0 manifest errors), popup/sidepanel mount with zero console/page errors; screenshots in `.test-reports/`. Full behavior fixtures return with FE-23/FE-32.

See [installation and usage](../huong-dan-cai-dat-va-su-dung.md), [shared backend](shared-backend-and-onboarding.md), [backend contract](../api/extension-backend-contract.md).

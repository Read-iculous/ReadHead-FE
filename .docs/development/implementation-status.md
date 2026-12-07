# Frontend implementation status

Updated: 2026-12-07. Chrome/Chromium Manifest V3 extension plus a separately built local Web Portal/help site. Light theme; Vietnamese/English interfaces. Identity follows the owner's X-User-ID decision; no JWT, OAuth or refresh token was added. This describes implemented behavior, not a public-production release.

## Planned, not implemented: gaze-adaptive assistance (2026-12-05)

Camera-based difficult-paragraph detection (client-side ONNX gaze, ADR-18) is **specified only** — see the [feature spec](../features/gaze-adaptive-assistance.md) and [GZ-001..009 tasks](../features/gaze-adaptive-tasks.md). No gaze code exists in `src/`. The insight/reporting-to-backend extension of this feature is deferred and out of MVP scope.

## Delivered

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
| Settings | Server BYOK vault, provider/model, independent interface and translation languages, accessibility, privacy, blacklist, personalization consent, **support profile (BE-35: persona + dwell/gaze assist toggles in the AI & language section)**, account/export/delete, conditional admin telemetry/moderation/feedback/audit |
| Display modes (FE-36) | **1-of-2 presentation switch** — classic side panel (default) or messenger-style in-page chat bubble; quick switch in the Action Popup, persisted device-local (`chrome.storage.local`, not cloud-synced), reactive on open tabs. Bubble: closed-shadow-DOM panel with selection-aware chat, SSE streamed through the service worker via Port (MV3 content-script fetch restriction), Stop/abort, citation chips revealing in place, sensitive-text preflight, **ephemeral history only** (like Privacy Mode, nothing persisted server-side), same reading-availability gate as the selection toolbar, top frame only |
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

## Build and use

- `npm run build` → `dist-extension/` (load unpacked).
- `npm run build:web` → `dist-web/`; `npm run preview:web` → port 5174, `/portal/` and `/help/`.
- `npm run type-check`, `npm run lint`, `npm test`, `npm run test:extension`.
- Reports under `.test-reports/` are local verification artifacts. Consult the delivery message for final run results; interrupted runs are not passes.

See [installation and usage](../huong-dan-cai-dat-va-su-dung.md), [shared backend](shared-backend-and-onboarding.md), [backend contract](../api/extension-backend-contract.md).

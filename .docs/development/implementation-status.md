# Frontend implementation status

> [!WARNING]
> **REBUILD BASELINE (2026-12-07)**: the repository was reset — `src/` and `package.json` are **deleted**; the build described below exists only on branch `backup/e84a7e7-truoc-khi-dap`. Everything in the "Delivered" table is a **previous-build behavior description used as the porting checklist for the rebuild** — re-verify each item after porting, do not treat it as current state. Contracts are synced to backend `0de3e85` (BE-35).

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

> **N/A until the rebuild re-scaffolds the repo** — there is no `package.json` at this baseline; the commands below describe the previous build only.

- `npm run build` → `dist-extension/` (load unpacked). *(previous build)*
- `npm run build:web` → `dist-web/`; `npm run preview:web` → port 5174, `/portal/` and `/help/`. *(previous build)*
- `npm run type-check`, `npm run lint`, `npm test`, `npm run test:extension`. *(previous build)*
- Reports under `.test-reports/` are local verification artifacts. Consult the delivery message for final run results; interrupted runs are not passes.

See [installation and usage](../huong-dan-cai-dat-va-su-dung.md), [shared backend](shared-backend-and-onboarding.md), [backend contract](../api/extension-backend-contract.md).

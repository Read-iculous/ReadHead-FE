# Frontend implementation status

Updated: 2026-12-05. The current deliverable is a working Chrome/Chromium Manifest V3 extension with a fixed light theme and Vietnamese UI. User-ID-only local access follows the owner's decision; JWT/OAuth/refresh are intentionally absent. This status describes implemented code, not the complete FE-01–FE-32 roadmap.

## Planned, not implemented: gaze-adaptive assistance (2026-12-05)

Camera-based difficult-paragraph detection (client-side ONNX gaze, ADR-18) is **specified only** — see the [feature spec](../features/gaze-adaptive-assistance.md) and [GZ-001..009 tasks](../features/gaze-adaptive-tasks.md). No gaze code exists in `src/`. The insight/reporting-to-backend extension of this feature is deferred and out of MVP scope.

## Named profiles and master power (2026-12-05)

Delivered: name-based `POST /profiles` onboarding, per-profile backend URL for REST/SSE/worker/health, persistent trusted-local identity with session migration, explicit ID recovery, and a device-local popup power switch. Pausing cancels AI, suppresses page UI/typography/proactive and preserves same-owner chat memory. No automatic replay on resume. See [shared-backend guide](shared-backend-and-onboarding.md). Frontend validation now covers 42 tests and 10 real-Chromium fixture checks; backend focused suite has 27 passing tests plus a disposable two-profile real-PostgreSQL check. The currently running server remains bound to loopback; no public deployment is claimed.

## Delivered surfaces and backend flows

| Surface | Implemented behavior |
|---|---|
| Side Panel → Đọc | Web article extraction, selection, explain/summarize/translate/chat, fetch SSE, Stop, copy confirmation, clickable citation previews, uncertainty/truncation notes, helpful/unhelpful/report feedback for persisted messages |
| Side Panel → Thư viện | Search/paginate conversations, read paginated messages, rename, delete/bulk delete, explicit same-URL bind/resume with the latest 100 messages; backend keeps full conversation context |
| Thư viện → Bài đã đọc | Explicit save with time observed while the reading surface is mounted and visible; search, date/domain filters, open source, cached summary, clear history |
| Thư viện → Ghi chú | Explicit selection save with note/four colors, current-page filter, pagination, edit/delete; creation source remains pinned if the active tab changes |
| In-page highlights | CSS Custom Highlight API restores matching saved text inside article/main paragraphs without replacing host DOM. Missing or cross-paragraph anchors remain available in the library. No claim of fuzzy anchoring or full overlap-edit popovers |
| Side Panel → Quiz | Source-grounded generation, sensitive-data preflight/one-shot consent, one attempt, complete zero-based answer set, score/explanation review, quiz history/status/date/domain filters, detail/resume; drafts/results isolated by tab/session/privacy mode |
| Side Panel → Tiến độ | 7/30/90-day reading/quiz/usage summaries, per-day score chart, source domains, aggregate token usage, consent-gated domain insights |
| Options → AI & ngôn ngữ | Add/replace/delete/revalidate encrypted-backend BYOK, provider/model/translation language; never persist raw keys |
| Options → Trải nghiệm đọc | Explanation level, bundled OpenDyslexic, font size, line spacing, Bionic emphasis, high contrast, live preview; versioned settings applied to article/main paragraphs in current pages |
| In-page proactive hints | Local paragraph dwell with visibility/idle guards, sensitive-text guard, one hint at a time, cooldown, explicit Explain action, dismiss API; requires saving reading preferences to opt in on this browser session and is paused in Privacy Mode |
| Options → Quyền riêng tư | Privacy/data-protection switches, personalization consent, domain blacklist; content UI/policy gates and backend remain authoritative |
| Options → Hồ sơ & dữ liệu | Update display name, change local identity, export JSON, advanced password change for password accounts, typed-confirmation account deletion |
| Sync integration | Pull changes with pagination, owner-bound in-memory cursor and 410 full-pull recovery; version-checked single-mutation push for conversation rename/highlight edits. Conflicts retain the editor draft and offer explicit reload |
| Options → Quản trị | Admin-role-only telemetry/timeframes, provider/error distribution, user search/status moderation with confirmation, feedback review, audit log/action filter. Ordinary accounts never mount these queries |
| Popup | Persistent device master power switch (also before onboarding), health/provider/model status, quick Privacy Mode switch, open Side Panel/Options |

## UI/UX and privacy behavior

- Four persistent workspace navigation entries: Đọc, Thư viện, Quiz, Tiến độ. Settings use separate categories; advanced account controls are collapsed.
- Neutral empty/loading states, explicit save results, pagination, accessible labels/radio fieldsets, Radix focus-managed dialogs, keyboard focus rings, reduced motion and a fixed light palette.
- The selection bubble has five actions. “Lưu đoạn” opens the Side Panel note confirmation/editor before a save; it does not immediately create a backend record.
- Storage is trusted-context-only. Content scripts receive only reading preferences and page-scoped highlight projections; no User ID, tokens or raw BYOK keys are sent to the host page.
- AI streams stay in the source workspace across tab switches; new URL/privacy mode creates a separate workspace. Session changes remount feature state and clear cached owner data.
- AI is never automatically replayed. Reading-history save and quiz generation require explicit user actions. Proactive suggestions require local activation and do not automatically execute an AI task.
- Private chat/quiz drafts stay in panel memory. Private quizzes expire server-side after 30 minutes and are not in history. Explicit saved highlights remain persistent in Privacy Mode.

## Remaining roadmap work

- Persistent offline draft recovery, a durable mutation outbox and background offline reconciliation are not delivered. Online saves and sync push/pull are implemented; failed writes require user action.
- PDF text extraction/OCR, cross-origin iframe reading, full SPA DOM self-healing, rich in-page highlight edit popovers and citation-to-DOM jumping remain pending.
- Standalone Web Portal/help site, full English UI/i18n and KaTeX rendering remain pending. Account email/reset-link UI is intentionally absent in the current mode because the legacy `/auth/*` routes are disabled.
- A complete WCAG/performance audit, full production security review and live-provider quality campaign are not claimed. Proactive detection uses a viewport/dwell heuristic, not eye tracking or comprehension measurement.

## Verification

- Strict TypeScript, ESLint, production build and focused Vitest regressions are run for this extension release (current results in `.test-reports/` and the delivery message).
- Expanded real Chromium smoke: connect/BYOK/settings; real article extraction/SSE/tab isolation; feedback/history/rename; highlight create; quiz generation/submit/review/statistics; content typography and security boundaries. Backend/provider responses in this test are synthetic fixtures, with no live provider charge.
- Eight read-only business API checks against the running local backend returned HTTP 200 with the expected shapes: conversations, visits, highlights, quiz history, reading statistics, quiz statistics, usage and reading insights.
- Earlier backend identity/CORS/vault checks are historical evidence, not a claim of rerunning the whole backend suite in this frontend change.

See [installation and usage](../huong-dan-cai-dat-va-su-dung.md), [quickstart](extension-quickstart.md), [backend contract](../api/extension-backend-contract.md), and [full roadmap](tasks.md).

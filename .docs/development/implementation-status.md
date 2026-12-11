# Frontend Implementation Status

Updated: 2026-11-29. Implementation status is separate from documentation/test readiness. **The ReadHead-FE repository contains no `src/` yet — every task below is documentation-complete only.**

| Roadmap | Planned source (per `tasks.md`) | Status |
|---|---|---|
| FE-01 (Phase 1) | `package.json`, `vite.config.ts`, `tsconfig.json`, `public/manifest.json` (multi-target Vite + MV3 engine) | Docs complete; NOT implemented |
| FE-02 (Phase 1) | `src/shared/components/`, `tailwind.config.ts` (design system, Shadow-compatible primitives) | Docs complete; NOT implemented |
| FE-03 (Phase 1) | `src/shared/types/`, `src/shared/services/apiClient.ts` (typed Axios client + JWT lifecycle) | Docs complete; NOT implemented |
| FE-04 (Phase 1) | `src/shared/services/sseStreamReader.ts`, `src/shared/hooks/useAIStream.ts` (fetch-based SSE engine) | Docs complete; NOT implemented |
| FE-05 (Phase 1) | `src/shared/services/storageAdapter.ts`, `src/shared/stores/` (Zustand stores + storage abstraction, auth gate) | Docs complete; NOT implemented |
| FE-06 (Phase 2) | `src/extension/background/` (service worker, lifecycle, cross-context bus) | Docs complete; NOT implemented |
| FE-07 (Phase 2) | `src/extension/content/` (closed Shadow DOM action menu, selection watcher) | Docs complete; NOT implemented |
| FE-08 (Phase 2) | `src/extension/content/DOMExtractor.ts`, `spaInterceptor.ts`; PDF: `src/extension/sidepanel/pdfExtractor.ts` (pdfjs-dist, Side Panel-owned — content scripts do not run in the PDF viewer) | Docs complete; NOT implemented |
| FE-09 (Phase 2) | `src/extension/content/AccessibilityRenderer.ts` (OpenDyslexic & Bionic, non-destructive) | Docs complete; NOT implemented |
| FE-10 (Phase 2) | `src/extension/content/DwellTracker.ts`, `ProactiveHintChip.tsx` (local-first proactive cues) | Docs complete; NOT implemented |
| FE-11 (Phase 3) | `src/extension/sidepanel/SidePanelApp.tsx` + tab isolation coordinator | Docs complete; NOT implemented |
| FE-12 (Phase 3) | `src/extension/sidepanel/components/` streaming chat, KaTeX, citations | Docs complete; NOT implemented |
| FE-13 (Phase 3) | `src/extension/sidepanel/components/QuizCard.tsx` (quiz subsystem + review) | Docs complete; NOT implemented |
| FE-14 (Phase 3) | `src/extension/sidepanel/components/FeedbackWidget.tsx`, `FeedbackReportPopover.tsx` | Docs complete; NOT implemented |
| FE-15 (Phase 3) | `src/extension/popup/`, `src/extension/options/` (BYOK vault & settings) | Docs complete; NOT implemented |
| FE-16 (Phase 4) | `src/shared/services/sensitiveDataInspector.ts`, domain privacy gate | Docs complete; NOT implemented |
| FE-17 (Phase 4) | Draft autosave store, offline resilience, session purge (30-day TTL, LRU 50) | Docs complete; NOT implemented |
| FE-18 (Phase 4) | `src/shared/services/syncClient.ts`, `outboxQueue.ts`, `ConflictResolverModal.tsx` | Docs complete; NOT implemented |
| FE-19 (Phase 4) | `src/extension/content/HighlightManager.ts`, `HighlightPopover.tsx` | Docs complete; NOT implemented |
| FE-20 (Phase 5) | `src/web/router.tsx`, dashboard pages (analytics, history, settings, export, privacy center, RequireAdmin) | Docs complete; NOT implemented |
| FE-21 (Phase 5) | `src/web/pages/admin/` (TelemetryDashboard, UserManagementPage, FeedbackReviewPage) | Docs complete; NOT implemented |
| FE-22 (Phase 5) | `src/web/pages/docs/` (static help center, BYOK handbook, i18n vi/en) | Docs complete; NOT implemented |
| FE-23 (Phase 6) | `vitest.config.ts`, `src/tests/` (unit + integration suite, Chrome API mocks) | Docs complete; NOT implemented |
| FE-24 (Phase 6) | `scripts/package-extension.js`, bundle optimization & security audit | Docs complete; NOT implemented |
| FE-25 (Phase 2) | `src/extension/onboarding/` (first-run wizard: auth → BYOK → defaults) | Docs complete; NOT implemented |
| FE-26 (Phase 5) | `src/web/pages/dashboard/QuizHistoryPage.tsx`, `QuizProgressChart.tsx`, side panel quiz history list | Docs complete; NOT implemented |
| FE-27 (Phase 4) | `src/extension/sidepanel/components/ConversationHistoryDrawer.tsx`, `conversationBindService.ts`, `BulkWipeDialog.tsx` | Docs complete; NOT implemented |
| FE-28 (Phase 5) | — (docs-only: `technical/cws-listing.md` CWS submission prep) | Docs complete; NOT implemented |
| FE-29 (post-audit addition — Phase 2 surfaces: content script + background) | `src/extension/background/readingHistoryRecorder.ts`, `src/extension/background/__tests__/readingHistoryRecorder.test.ts` (reading-time recording via `POST /reading/history`) | Docs complete; NOT implemented |
| FE-30 (post-audit addition — Phase 6) | `src/shared/i18n/` (i18next shared instance, `locales/vi.json` + `en.json`, runtime `ui_language` switch) | Docs complete; NOT implemented |
| FE-31 (post-audit addition — Phase 6) | `src/shared/services/errorTelemetry.ts` + `__tests__/errorTelemetry.test.ts` (anonymized client error telemetry, `VITE_ENABLE_ANALYTICS` kill switch) | Docs complete; NOT implemented |
| FE-32 (post-audit addition — Phase 6) | `e2e/` (Playwright config + `onboarding` / `ask-ai` / `offline` / `sync-conflict` smoke specs, mock BE fixtures) | Docs complete; NOT implemented |

## Scope notes

- **FE-29 was added after the 2026-11-29 docs audit**: no FE task previously owned the client-side recording path for `POST /reading/history` (contract §2.6). The new task (real-dwell recorder, fire-and-forget, privacy/blacklist/offline gated) closes that gap and is documentation-complete but not implemented.
- **FE-30→FE-32 were added in the same post-audit pass** (i18n infrastructure, client error telemetry, E2E smoke suite — see `development/tasks.md` Phase 6); they are likewise documentation-complete only, with no `src/` or `e2e/` artifacts in the repository.
- **No code exists**: there is no `src/`, no `manifest.json`, no package manifest lockfile. All "Planned source" paths describe where implementation is specified to live per `development/tasks.md`; none has been created.
- **No checks performed**: unlike the BE status file, no build, test, lint or coverage verification has been run — there is nothing to run against. Verification steps are specified per task in `tasks.md` and remain outstanding.
- **Contract sync (updated 2026-12-05, second pass)**: the BE has shipped through **BE-33 (2026-12-05)**. Every endpoint previously labeled "planned — BE-xx" in `api/backend-contract.md` is now **Live** and has been re-verified against `ReadHead-BE/.docs/api/endpoints.md` (which matches BE code 57/57): **BE-19** (verify-email + resend, forgot/reset password, `PATCH /users/me` email-change, admin send-reset-link), **BE-20** (`GET /users/me/usage`), **BE-21** (`ui_language`/`target_language` + `UNSUPPORTED_LANGUAGE`), **BE-22** (quiz history / stats / detail — `page_size` default **50**), **BE-23** (personalization consent + settings in the `/sync` payload), **BE-24** (`GET /users/me/reading-insights`, `GET /reading/history/stats`, `POST /ai/proactive/dismiss`), **BE-25** (`GET /users/me/export`), **BE-26** (bulk delete, rename, `PATCH /reading/highlights/{id}`, 200-highlights-per-page limit), **BE-27** (admin `search`, `error_breakdown`, `LAST_ADMIN_LOCKOUT`, audit-logs — the latter explicitly out of FE MVP scope), **BE-28** (`GET /reading/history` list filters — note: **not** extended to `/reading/highlights`), **BE-29** (`PATCH /users/me/password`) and **BE-31** (sync batch limits, `page_content` cap, `dwell_time_seconds` bound). Error-code realignments (SETTINGS_VERSION_CONFLICT / REFRESH_TOKEN_MISMATCH / INVALID_ANSWER_SET / INVALID_PROVIDER_MODEL_PAIR) are **Live since BE-32**. Post-roadmap BE fixes synced the same day: **BE-33** (performance harness + AI-eval assets — BE-internal, no FE contract impact), **USR-03** (email-change grace — old email stays the login identity until the new one is verified; session never interrupted, last-confirmed link wins) and **SYN-05** (sync cursors are tenant-bound per user; a foreign cursor is just `400 INVALID_SYNC_CURSOR` — the FE account-switch purge already complies). Details: `knowledge/spec-gaps.md` §3.1.
- Docs-only deliverables (`technical/cws-listing.md`, `architecture/decisions.md` ADR-07→13, `development/implementation-status.md`) are themselves complete.

# Parallel Work Split — Two-Stream Development

> **Purpose**: divide the 32 tasks in `development/tasks.md` between **two developers working in parallel on two branches** with minimal merge conflicts. Created 2026-12-05 from the dependency graph + planned file paths of every task.
>
> **The conflict-avoidance mechanism is directory ownership**: each stream owns a disjoint set of directories and files. Everything shared is built **once, on `main`, before the split** (Phase 1 gate).
>
> **REBUILD ADDENDUM (2026-12-07)**: this split is reused for the rebuild. Corrections: (1) **FE-07** (Closed Shadow DOM Floating Action Menu) was missing from Stream A — inserted as task #2 below; (2) **FE-28** (CWS listing) is docs-only and **unassigned** — it touches no code and is excluded from both streams; (3) the Phase 1 gate now starts from **re-scaffolding** (no `package.json` exists at the rebuild baseline — the full dependency list in `technical/dependencies.md` is the source); (4) **FE-42** (support profile card, BE-35 — renumbered from FE-35 on 2026-12-07 to free the ID for Spec v2's session-per-URL task; surface moved to Web Portal `/settings` per [FE Spec v2](../ui/fe-spec-v2.md)) joins Stream A after FE-15.

---

## 0. Phase 1 Gate — MUST land on `main` before the split

**FE-01 → FE-02 → FE-03/05 → FE-04** (Phase 1: scaffolding, design system, typed API client, stores, SSE engine) plus **all `package.json` dependencies** (the full list already lives in `technical/dependencies.md`) and the **multi-target `vite.config.ts` / `manifest.json` / `tailwind.config` skeletons for both streams**.

> **Rebuild note (2026-12-07)**: at the rebuild baseline there is no `package.json` — the gate's first step is re-scaffolding FE-01 from `technical/dependencies.md` (port the previous scaffolding from `backup/e84a7e7-truoc-khi-dap` where possible).

- Work this as a single PR (`feat/foundation-phase1`) — paired, or by whoever starts first while the other reviews.
- Rationale: every later task imports from `src/shared/**` and the root configs. If two people build the foundation in parallel, every merge is a rewrite. After this PR merges, both stream branches fast-forward onto it and diverge cleanly.
- **After the gate**: FE-03's `apiClient` interfaces and FE-05's store shapes are **frozen contracts** — extend via new files, never by editing their signatures.

---

## 1. Stream A — Chrome Extension (`feat/ext-stream`)

**Owner directories**: `src/extension/**` (entire tree) + the extension-serving files in `src/shared/` listed below.

**Task order** (dependencies internal to the stream — no cross-stream blockers):

| # | Task | Depends on | Notes |
|---|---|---|---|
| 1 | FE-06 Background Service Worker & Cross-Context Bus | foundation | owns `src/extension/background/` |
| 2 | FE-07 Closed Shadow DOM Floating Action Menu & Selection Watcher | FE-02, FE-06 | `src/extension/content/` — **added 2026-12-07 (was missing)** |
| 3 | FE-09 Accessibility Modifiers (OpenDyslexic/Bionic) | FE-02, FE-06 | `src/extension/content/` |
| 4 | FE-08 Article Extractor, SPA Interceptor & PDF Ingestion | FE-01, FE-06 (+FE-11 for PDF panel path) | `src/extension/content/`, sidepanel host page — **PDF slice excluded by owner; extractor+SPA only** |
| 5 | FE-10 Dwell Tracker & Proactive Cues | FE-06, FE-03, FE-05 | `src/extension/content/` |
| 6 | FE-11 Side Panel Workspace & Tab Isolation | FE-04, FE-05 | `src/extension/sidepanel/` |
| 7 | FE-12 Streaming Chat, KaTeX & Citations | FE-11 | `src/extension/sidepanel/` |
| 8 | FE-13 Quiz Card Subsystem | FE-11 | `src/extension/sidepanel/` |
| 9 | FE-14 Feedback Widget | FE-12 | `src/extension/sidepanel/` |
| 10 | FE-15 Popup & Options (BYOK Vault) | FE-03, FE-05 | `src/extension/popup/`, `src/extension/options/` — **BE-34: custom provider, base_url, /api-keys/test, any-model input** |
| 11 | FE-42 Support Profile Card (persona + assist toggles) | FE-15, FE-18 | **added 2026-12-07 (BE-35)** — was "FE-35"; per Spec v2 the surface is Web Portal `/settings`, not Options |
| 12 | FE-16 Sensitive Content Inspector & Privacy Gate | FE-03 | **A-owned shared files** (below) |
| 13 | FE-17 Draft Autosave, Offline Resilience & Purge | FE-05 | **A-owned shared files** |
| 14 | FE-18 Sync Client, Conflict Resolution & Outbox | FE-03, FE-05 | **A-owned shared files** |
| 15 | FE-19 In-Page Highlights Manager | FE-06, FE-18 | `src/extension/content/` — FE-18 is in-stream, no handoff |
| 16 | FE-25 Onboarding Wizard + Side Panel auth views | FE-03, FE-11 | `src/extension/onboarding/`, sidepanel auth — **profile-based onboarding, not Auth wizard (see FE-25 annotation)** |
| 17 | FE-27 Conversation History, Bind/Rebind & Bulk Wipe | FE-11 | sidepanel + `useTabContextStore` |
| 18 | FE-29 Reading History Recorder | FE-06, FE-10 | `src/extension/background/` |

**A-owned files outside `src/extension/`** (all NEW files — no overlap with B):
- `src/shared/services/sensitiveDataInspector.ts` (FE-16)
- `src/shared/services/draftService.ts` + offline detection (FE-17)
- `src/shared/services/syncClient.ts` + outbox (FE-18)
- `src/shared/components/SensitiveDataModal.tsx` (FE-16), `ConflictResolverModal.tsx` (FE-18)
- `src/shared/stores/useTabContextStore.ts` (FE-27)

---

## 2. Stream B — Web Portal & Platform (`feat/web-stream`)

**Owner directories**: `src/web/**` (entire tree) + platform/QA files listed below.

**Task order**:

| # | Task | Depends on | Notes |
|---|---|---|---|
| 1 | FE-20 Web Portal Scaffold & User Dashboard | FE-03 | `src/web/**` — the stream's cornerstone |
| 2 | FE-26 Quiz History & Progress Views | FE-20 | `src/web/pages/` (REST `GET /quiz*` only — does **not** need FE-13's card UI) |
| 3 | FE-21 Admin Telemetry & Moderation | FE-03, FE-20 | `src/web/pages/` |
| 4 | FE-22 Static Docs & Help Center | FE-01 | `src/web/pages/` (docs target) |
| 5 | FE-30 i18n Infrastructure (i18next) | FE-01 | `src/shared/i18n/` — NEW directory, B-owned |
| 6 | FE-31 Client Error Telemetry | FE-01 | `src/shared/services/telemetryClient.ts` — NEW file, B-owned |
| 7 | FE-23 Unit & Integration Test Suite | FE-01 + surfaces from A | `src/tests/` — see handoffs |
| 8 | FE-24 Bundle Optimization, Security Audit & Packaging | FE-01 + A's manifest work | see handoffs |
| 9 | FE-32 E2E Playwright Smoke Suite | FE-03/05/11/12/16/17/18/25 | `e2e/` — after both streams converge |

---

## 3. Ownership & Conflict Rules

1. **`package.json` is frozen after the Phase 1 gate.** All dependencies are pre-added there (see `technical/dependencies.md`). Need a new lib? Open a small PR to `main` ("chore: add X"), then both streams rebase. Never add deps silently on a stream branch.
2. **`vite.config.ts`, `manifest.json`, `tailwind.config`, `tsconfig` are foundation-owned.** Both targets and entry points are pre-declared in the gate. Stream-specific additions (e.g. FE-06's `contextMenus` permission) go through a coordination PR to `main`, not a stream commit.
3. **No barrel/`index.ts` re-export files in `src/shared/`** — import modules directly by path. Barrel files are the #1 parallel-conflict generator.
4. **A shared file belongs to exactly one stream.** If you need a change in a file the other stream owns (list in §1/§2), ask the owner to make it, or take it via a `main` PR and rebase.
5. **New shared code = new file.** Both streams may add *new* files under `src/shared/` in their own subdirectories; never edit the other stream's existing shared files.
6. **Rebase on `origin/main` daily**; PRs to `main` per task-group (not per task) to limit review overhead.

---

## 4. Cross-Stream Handoffs (the only synchronization points)

| Handoff | From → To | What | Suggested timing |
|---|---|---|---|
| H1 | A (FE-11/12/13/14) → B (FE-23) | Side Panel components exist for tests to render | after A's FE-14 merges |
| H2 | A (FE-06..10/15/25/29 manifest/permissions) → B (FE-24) | final manifest & permissions for packaging audit | after A's FE-29 merges |
| H3 | Both → B (FE-32) | e2e journeys need onboarding (A), chat (A), drafts (A), sync (A) + web (B) | last task in the project |
| H4 | A (FE-16 ErrorBanner consumer) ← B n/a | none — FE-02 primitives from the gate serve both | — |

FE-23/24 are assigned to B for ownership but **expect idle time waiting on H1/H2** — B should interleave them with FE-30/31 and pick up FE-22 (fully independent) while waiting. If the two devs prefer balanced load, FE-23 can move to A (it tests mostly extension code) — decide at the gate.

---

## 5. Load Balance

- **Stream A**: 18 tasks — the bulk of user-facing extension work (Phases 2–4, incl. FE-07 + FE-42).
- **Stream B**: 9 tasks — web portal (FE-20/21/22/26 are large), i18n, telemetry, QA/packaging/e2e.
- **FE-28**: docs-only, unassigned — no stream owns it.
- Roughly balanced by effort; A is wider, B is deeper. Re-check at the mid-point: if B finishes FE-20/21/22/26 early, pull FE-23 (or FE-15's Options page) over with A's sign-off.

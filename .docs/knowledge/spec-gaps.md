# Spec Gaps & Cross-Repo Observations — ReadHead-FE

> **Purpose**: single register of requirement-level gaps found in the 2026-12-05 FE docs audit, plus **BE-side documentation issues** observed but deliberately **not fixed from this repo** (BE owns its docs; see §3). Each item carries an ID referenced from `development/tasks.md` / UI docs.
>
> **Status**: all 7 SRS-level gaps were **chốt (finalized) by the product owner on 2026-12-05** and the decisions were **applied to the Main spec files the same day** (BRS notes, SRS FR-HL group + FR-CMP-02 note + VT-30, RTM §3 items 7–13). §3 items were fixed in the BE repo the same day (with the owner's approval), except where noted.

---

## 1. SRS-level gaps — decisions finalized 2026-12-05

### GAP-01 — Manual content input when extraction fails (`RESOLVED 2026-12-05`, referenced by FE-32)
- **Spec demand**: `SyRS SYS-FUN-016`, OpsCon Scenario 2/7, `VAL-03` all require that when automatic extraction fails, the flow degrades safely (limitation notice; no AI request pretends the page was read). The SRS defines **no FR code** for a manual-input surface (`FR-CNT-01…08` and `UI-10` only require the notice).
- **Decision**: the MVP ships the **extraction-limit notice only** (composer disabled, nothing sent). A manual paste-to-composer fallback is **deferred to the post-MVP backlog**; when picked up it must get its own FR (SRS amendment) and an FE task.
- **Consequence**: FE-08 stays at the "extraction failed" banner; FE-32's VAL-03 journey asserts the notice path only (task text updated accordingly).
- **Applied**: RTM (HCI (4).md) §3 item 11 records the decision.

### GAP-02 — Highlights have no SRS requirement (`RESOLVED 2026-12-05`)
- **Spec demand**: OpsCon §1.2.1.14 states the "notes" need is **covered by highlights**; the BE has shipped full highlights endpoints (`/reading/highlights` CRUD, tombstones, 200/page limit — Live since BE-26); FE-19 + the Web Highlights page (FE-20) implement it.
- **Decision**: highlights are recorded as an **OpsCon-derived product decision**, built end-to-end (BE-26 + FE-19/FE-20). The **FR-HL-01…06 group was added to SRS §3.2.9 + verification row VT-30 (§4.2)** as an administrative amendment on 2026-12-05 — traceability restored.

### GAP-03 — BR-21 (restore last reading position) contradicts FR-CNT-07/08 (`RESOLVED 2026-12-05`)
- **Conflict**: `BRS BR-21` (SHOULD: restore the last reading position) vs `FR-CNT-07/08` + `SyRS SYS-TRANS-01`, which **forbid** auto-restoring page/context state.
- **Decision**: **FR-CNT-07/08 + SYS-TRANS-01 win** — no auto-restore of page/context state. BR-21 is annotated as *superseded by FR-CNT-07/08* in the **BRS (HCI.md) and RTM §3 item 7** (2026-12-05). FE docs already implement the forbidding side (explicit rebind only, `FR-SYN-08`) — no FE change.

### GAP-04 — FR-CMP-02 quiz trigger & frequency configuration (`RESOLVED 2026-12-05`)
- **Gap**: `FR-CMP-02` says quizzes are offered "after reading a suitable amount, per configured conditions"; `BR-07` mentions user-configurable frequency — but "conditions" are undefined and no FE task implements an auto-suggestion trigger or its configuration UI.
- **Decision**: the MVP scopes FR-CMP-02 to **user-initiated quizzes** (FE-13/FE-26 as built). The automatic reading-milestone trigger and any user-facing frequency setting are **post-MVP backlog**; when picked up, the SRS must define the trigger condition (e.g. dwell milestone × `proactive_assistance_enabled`) and an FR for the configuration UI. **Applied**: inline note added to FR-CMP-02 in SRS §3.2.6 + RTM §3 item 9 (2026-12-05).

### GAP-05 — Per-request result adjustment (BR-08) has no FR (`RESOLVED 2026-12-05`)
- **Gap**: `BR-08` ("ask to re-explain, adjust length/detail on the spot") has no dedicated FR and no FE task builds per-request quick controls.
- **Decision**: BR-08 is fulfilled for the MVP via **general chat follow-up** and **opt-in personalization controls** (`FR-PRV-04/07`). The **BRS (HCI.md) BR-08 note + RTM §3 item 10** record this (2026-12-05); no dedicated per-request control FR is added.

### GAP-06 — Web verification / password-reset pages lack a requirement anchor (`RESOLVED 2026-12-05`, low risk)
- **Gap**: the UI surfaces (web `/verify-email`, `/forgot-password`, `/reset-password` — and their extension-side mirrors) are fully specified in FE docs but have no FR/UI code in the SRS; only the backend logic has codes (`FR-ACC-07…13`, `NFR-SEC-16`).
- **Decision**: these pages are **specified at the FE-docs level** (`ui/web-dashboard.md` §2, `ui/extension-surfaces.md` §4), referencing the backend-logic FRs — **no new SRS UI codes for the MVP**. **Applied**: RTM §3 item 12 (2026-12-05).

### GAP-07 — User Portal surface scope is implicit (`RESOLVED 2026-12-05`, low risk)
- **Gap**: OpsCon §1.2.1.14 defines the Web User Dashboard, but the SRS assigns web-portal FRs only implicitly (`FR-CMP-06`, `FR-OPS-07`).
- **Decision**: the component assignment documented in `architecture/overview.md` (web owns history/highlights review, exports, account & GDPR center, quiz progress; extension owns everything else) is **canonical for the MVP**. **Applied**: RTM §3 item 13 (2026-12-05); recommended to mirror into the SRS at its next revision.

### GAP-08 — FE Spec v2 settings missing from the BE Settings schema (`RESOLVED 2026-12-07` — BE-36 Live)
- **Gap**: owner-approved [FE Spec v2](../ui/fe-spec-v2.md) introduces two user settings absent from the BE `Settings` schema (which rejects unknown fields, `extra="forbid"`): **presentation mode** (`bubble` | `side_panel`, default `bubble`) and **auto-gen quiz** (default `false`). As-is they cannot sync across devices via `/users/me/settings` + `/sync`.
- **Decision (owner, 2026-12-07)**: the **BE adds two fields** to the Settings schema + `/sync` settings payload (`presentation_mode`, `auto_quiz_enabled`) with backend defaults (`bubble`, `false`).
- **Resolution (2026-12-07)**: **Live since BE-36** (ReadHead-BE PR #57, squash `475f14c`; migration `0015_spec_v2_settings_fields`). Both fields now round-trip `GET/PATCH /users/me/settings` and `/sync` push/pull with partial-update semantics (absent fields are never nulled); unknown enum values return `422 VALIDATION_ERROR` with `field="presentation_mode"`. The FE **must remove the device-local fallback** and treat both as ordinary synced settings fields — see `ui/web-dashboard.md` §4.3, `ui/extension-surfaces.md` §3.6 and `api/backend-contract.md` (`UserSettingsObject`).

---

## 2. Product decisions already reflected in FE docs (for traceability)

- **"Notes" removed from scope** — covered by highlights (OpsCon §1.2.1.14); no pin action exists (removed from spec). Reflected in FE-27 / extension-surfaces §3.1.
- **8 translation languages** (`vi,en,ja,zh,ko,fr,de,es`), `ui_language` limited to `vi/en` (decision 2026-11-29) — reflected in FE-30, Options §7.2, i18n.md.
- **Block-all mixed-content policy + per-request override** (`FR-SEC-07`, ADR-021, 2026-11-29) — reflected in FE-16/FE-12 and `backend-contract.md` §3.
- **Client-side quiz tab filtering**: `GET /quiz` has no tab filter (contract §2.5); FE-13 filters client-side keyed by `reading_session_id` — documented product/contract decision, not a bug.

---

## 3. BE-side observations — fixed 2026-12-05 (applied from this repo with the owner's approval)

Found during the 2026-12-05 audit; re-checked after BE commit `62f071f`. **All items below were fixed on 2026-12-05:**

| # | File | Issue (as found) | Fix applied |
|---|---|---|---|
| B-1 | `ReadHead-BE/README.md` | Claimed implementation covers "BE-01–BE-16 and BE-18" — stale; the BE has shipped through **BE-33** (2026-12-05) | README now states coverage through BE-33 (BE-17 deferred by the user), points to `e2e-scenarios.md` + `implementation-status.md` |
| B-2 | `ReadHead-BE/.docs/api/error-codes.md` §2.6 | `UNSUPPORTED_MODEL` row listed only `gemini-1.5-flash`/`gemini-1.5-pro` — missing `gemini-3.1-flash-lite-preview` / `gemini-3.5-flash-lite` (present in `endpoints.md` §5.2, code, and BE `tech-stack.md`) | Whitelist in the row updated + "mirrors `SUPPORTED_MODELS`" note; status `Active` → `Live` |
| B-3 | `ReadHead-BE/.docs/api/endpoints.md` + `schema.md` + `relationships.md` + `auth-flow.md` + `decisions.md` + `project-overview.md` + `deployment.md` | Residual stale labels: quiz history "planned — BE-22" + `"page_size": 20` example vs default 50; `dwell_time_seconds` bound "planned — BE-31"; schema/token-table/admin-audit/ADR-015/ADR-020/ADR-022/change-password/`RESEND_API_KEY` all still marked planned although migrations `0005`/`0008`/`0009`/`0010` exist | All labels synced to **Live since BE-nn** with correct migration numbers; quiz example `page_size` corrected to 50; `is_bookmarked` note rewritten (column dropped by migration `0010`) |
| B-4 | `ReadHead-BE/.docs/api/error-codes.md` | 5 codes carried a non-legend `Active` status although Live since BE-31/32 (the legend only defines `Live`/`Planned`/`Reserved`) | All `Active` status cells → `Live` (REFRESH_TOKEN_MISMATCH, INVALID_PROVIDER_MODEL_PAIR, INVALID_ANSWER_SET, SETTINGS_VERSION_CONFLICT, UNSUPPORTED_MODEL) |
| B-5 | Root `README.md` (Main repo) | Said the six ISO 29148 specs live in `ReadHead-FE/HCI*.md` — actually in the root `.docs/` | Fixed earlier on 2026-12-05 (README + FE agent rules/workflows point to `ReadHead/.docs/HCI*.md`) |

### 3.1 BE additions synced into FE docs (2026-12-05)

- **BE-33** (performance harness + AI evaluation assets, thresholds) — BE-internal; no FE contract impact.
- **USR-03** (email-change grace via `pending_email`): the **old email remains the effective login identity until the new address is verified**; the session is never interrupted on email change; the link confirmed **last** wins. Synced into `api/backend-contract.md` (`PATCH /users/me`), `ui/web-dashboard.md` §3.3, `ui/extension-surfaces.md` §7.1, and FE-20's `AccountSettings` acceptance criteria.
- **SYN-05** (sync cursor tenant binding): cursors are issued per user; a foreign/reused cursor returns `400 INVALID_SYNC_CURSOR` indistinguishable from a malformed one. Synced into `api/backend-contract.md` `/sync/pull` — the FE's account-switch purge (cursor wipe) already satisfies it.
- BE also added a manual E2E checklist (`.docs/development/e2e-scenarios.md`, groups G0–G10) — useful cross-reference for FE-32's journey design.

---

## 4. Maintenance rule

Any future BE status change (`planned → Live`) or new error code must update, **in the same change set**: `api/backend-contract.md`, `development/implementation-status.md`, and — if an FE task depends on it — the task rows in `development/tasks.md`. The §1 decisions are **final for the MVP**: re-opening a GAP-n requires a new dated decision entry appended below it (resolved entries are never deleted).

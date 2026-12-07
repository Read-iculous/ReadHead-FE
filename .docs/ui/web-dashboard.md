# Web Dashboard & Help Center Specification — ReadHead-FE

> Current delivery: statistics, history, account/export and conditional admin views live inside the extension (Side Panel/Options). A separate local Web Portal and help site are now built with `vite.web.config.ts` at `/portal/` and `/help/`. Public hosting is deferred. The current User-ID mode supersedes the legacy auth route designs below. See [implementation status](../development/implementation-status.md).

## 1. Web Portal Scope
The Web Management Portal complements the Chrome Extension, giving users and platform administrators a spacious, desktop-grade environment for managing settings, reviewing synchronized reading history, and monitoring system health.

```
┌────────────────────────────────────────────────────────────────────────────┐
│ WEB MANAGEMENT PORTAL (Vite SPA)                                           │
├──────────────────────────────┬─────────────────────────────┬───────────────┤
│ 1. User Dashboard            │ 2. Admin Portal             │ 3. Static Help│
│ - Reading History & Notes    │ - System Health & Telemetry │ - Quick Start │
│ - Comprehension Analytics    │ - User Account Management   │ - BYOK Guides │
│ - Cloud Sync & Export        │ - AI Provider Breakdown     │ - FAQs & Tips │
│ - BYOK Vault Management      │ - Error & Satisfaction Log  │ - Shortcuts   │
└──────────────────────────────┴─────────────────────────────┴───────────────┘
```

---

## 2. Public Routes (Unauthenticated)
- **`/login`**: Email + password sign-in form, mirroring the Side Panel login view (`ui/extension-surfaces.md` §4) for copy, semantics and OAuth behavior:
  - **Fields & actions**: email input, password input (masked, show/hide toggle), primary **Sign in** button, secondary link to `/register`, "Forgot password?" link to `/forgot-password`.
  - **Error states**:
    - `401 INVALID_CREDENTIALS` → inline neutral message *"Incorrect email or password."* (never reveals which field was wrong); form values except password preserved.
    - `403 EMAIL_NOT_VERIFIED` (`can_resend: true`) → **no generic error**; redirect to `/verify-email` (verify-pending view with resend, 3/hour countdown).
    - `401 USER_SUSPENDED` → *"Your account has been suspended."* notice and an immediate **local purge** (tokens + cached state cleared before redirect), per `api/backend-contract.md` §3.
    - `429 RATE_LIMIT_EXCEEDED` (login attempts) → inline warning *"Too many attempts. Try again in X minutes."*; submit disabled with countdown.
    - Network offline → neutral offline banner; submit disabled.
  - **OAuth**: "Continue with Google" and "Continue with GitHub" buttons — popup handshake with cancel/deny handling exactly as `technical/auth-flow.md` §4 (cancelled popup → neutral *"Sign-in was cancelled."*, buttons re-enabled, never a stuck spinner). **Popup blocker (`window.open` returns `null`)**: the OAuth buttons detect the blocked popup and render a neutral notice — *"Your browser blocked the sign-in window. Allow popups for this site, or continue below."* — with a **fallback link** that retries the flow in the same tab (redirect-based); buttons are re-enabled and the user is never left on a dead click.
  - **Loading state**: while a request is in flight the submit and OAuth buttons are disabled with a spinner (no double submission).
  - **Open-redirect allow-list**: any post-login `?redirect=` / `?next=` target is validated against internal routes only (`/dashboard/*`); external origins are ignored and replaced with the default route (`technical/auth-flow.md` §8).
- **`/register`**: Account creation form (name, email, password, confirm), consistent with the Side Panel "Create account" view:
  - **Password strength hint**: live hint checklist (minimum length, mixed case, digit/symbol) — advisory UI only; the backend remains the authority on password policy.
  - **Error states**: `409 EMAIL_ALREADY_EXISTS` → **neutral** anti-enumeration copy suggesting **forgot-password** (*"An account with this email may already exist — try signing in or reset your password."*); field-level `422 VALIDATION_ERROR` messages inline; network/offline states as on `/login`.
  - **Success** → redirect to the `/verify-email` **verify-pending** view ("Check your inbox" + resend-verification, 3/hour rate limit) — never straight into the dashboard.
- **`/verify-email`**: Consumes the verification token (`POST /auth/verify-email`). States: *Verifying…* → *Success* (redirect to `/login`) → *Expired / Invalid* (`400 VERIFICATION_TOKEN_EXPIRED` / `VERIFICATION_TOKEN_INVALID`) → shows a **resend verification** link (rate limit 3/hour) and a "Back to login" link.
- **`/forgot-password`**: Email input → `POST /auth/forgot-password` → always displays the neutral confirmation ("If an account exists…", anti-enumeration) regardless of account existence.
- **`/reset-password`**: Reads `?token=`, accepts new password + confirmation (`POST /auth/reset-password`). States: *Expired / Invalid token* → "Link expired or invalid" with a link back to `/forgot-password`; *Success* → informs the user that **all other devices have been signed out** (BE revokes every session), then redirects to `/login`.
- **`/goodbye`**: public post-account-deletion route (no `RequireAuth` guard). After `DELETE /users/me` succeeds, the portal purges all local tokens/state and redirects here — a neutral farewell screen (*"Your account and personal data have been deleted."* + backup-disclosure reminder) with no links back into authenticated surfaces (the session no longer exists).
- These routes are public (no `RequireAuth` guard); post-flow redirects are validated against internal routes only (open-redirect protection). All `/login` and `/register` copy exists in **both `vi` and `en`** (`web` namespace — `technical/i18n.md` §5).

---

## 3. User Dashboard Views (`/dashboard/*`)

### 3.1 Overview (`/dashboard/overview`)
High-level reading analytics cards plus an AI usage chart. **Every metric has exactly one owning data source** — nothing is derived client-side from paginated lists:

| Metric / Card | Data Source |
|---|---|
| Articles / week | `GET /reading/history/stats?from&to` → `articles_count` |
| Total reading time | `GET /reading/history/stats?from&to` → `total_reading_time_seconds` (formatted, e.g. "4h 32m") |
| Favorite domains | `GET /reading/history/stats?from&to` → `top_domains: [{domain, visits, reading_time_seconds}]` (top 5 with share bars) |
| Recent documents | `GET /reading/history/stats?from&to` → `recent: [...]` |
| Quiz accuracy | `GET /quiz/stats?from&to` → `overall.avg_score` |
| AI Usage Chart | `GET /users/me/usage?period=day|month` — response is `{period, items: [{date, provider, model, request_count, input_tokens, output_tokens}]}` (BE §3.6, one row per day × provider × model); the chart **groups `items` by date and provider** (stacked per provider: Gemini / OpenAI / Claude) with a day/month toggle, aggregating `input_tokens + output_tokens` per group. Renders "No usage data" when `items` is empty |
| Quiz Progress Chart | `GET /quiz/stats?from&to` (the dedicated chart-data endpoint — never derived client-side from paginated history). Renders "No quiz data" for empty ranges. **Days with no attempts may be omitted from `days` or returned as zero-attempt entries — the chart must handle both shapes** (never render a gap as a break/error, never invent zero rows for omitted days beyond axis continuity) |
| Quiz History Table | `GET /quiz` (`page`, `page_size`, `from`, `to`, `domain`, `status` filters). Rows show the score, or **"Not taken"** for `is_submitted: false`; unsubmitted quizzes are read-only with **no retry/retake action** — a new quiz must be generated from the page |
| **Domain Insights card** | `GET /users/me/reading-insights?from&to` |

**Domain Insights card** (below the metric cards): lists only domains with `difficulty_signal != "none"`, each showing the difficulty label (`low` / `medium` / `high`), `avg_quiz_score` with `quiz_trend`, and `assist_request_rate`. The card always carries the disclaimer label *"Suggestions are based on reading behavior and may be inaccurate"* (`FR-PRV-06`). State rules:
- **"Not enough data"**: domains with `has_sufficient_data: false` or `difficulty_signal: "none"` are excluded; with nothing left, the card renders the *"Not enough data yet"* empty state.
- **Consent OFF** (`personalization_consent: false`): consent gates **only proactive insight generation** (BE §5.3) — **viewing insights requires no consent**, so the card still renders its data; it additionally shows the note *"Turn on personalization to receive better-fit suggestions"* linking to the Privacy Center consent section (§3.3).
- **Privacy Mode ON**: the card shows the note *"New data is not being recorded while Privacy Mode is on"* (previously computed insights still render).
- **Dismiss**: closing the card suppresses it for **24 hours** (persisted locally), then it reappears.

### 3.2 Reading Analytics & History (`/dashboard/history`)
- **Searchable Reading Archive**: View all articles read across devices where ReadHead was used. Rows are `HistoryItem` objects mirroring BE `GET /reading/history`: `id`, `page_url`, `page_title`, `reading_time_seconds`, **`visited_at`** (the visit timestamp — the table's date column renders it), plus `cached_summary` and `is_bookmarked` (returned by the BE; the MVP UI exposes no bookmark action).
- **Filters**: By Date and Domain. Both filters are **backed by query params `from`/`to`/`domain`** on `GET /reading/history` (**Live since BE-28**). All `from`/`to` values are **UTC** (BE §7.10 convention, same as `/quiz` and stats endpoints); `from > to` is rejected client-side, and a server round-trip would return `422 VALIDATION_ERROR`.
- **Date display timezone**: query parameters are UTC, but **all rendered dates/times use the user's local timezone** (data arrives in UTC and is formatted with the browser locale/timezone). Example: a visit recorded at `2026-11-29T16:30:00Z` renders as **23:30** for a UTC+7 user and therefore falls on **Nov 30 local** — the row groups under the user's local day, exactly as the user experienced it.
- **Empty state (Reading History table)**: when the query returns zero rows — an account that has never recorded history **or any filter combination matching nothing** (including after applying date/domain/search filters) — the table renders an illustrated **"Nothing here yet"** empty card (*"No reading history matches. Try widening the date range or clearing filters."* with a **Clear filters** action when filters are active). A page beyond `total_pages` also returns an empty `items` array (200 OK — global pagination convention, `api/backend-contract.md` §1) and must render the same empty state, never a blank table or an error.
- **Export Capabilities — two distinct kinds, never conflated**:
  - **Export notes** (Markdown `.md`, PDF, JSON): exports highlights, notes, summaries, and chat transcripts — assembled **client-side** from the list endpoints (`GET /reading/highlights`, `GET /conversations/{id}/messages`, `GET /reading/history`); there is no dedicated server endpoint for this. Large exports are assembled in a web worker via `Blob` URL to avoid tab freeze. **Partial-failure handling**: these exports pull multiple sources — if any one list endpoint fails mid-export (network error, `5xx`, rate limit), the export stops with a **partial-failure notice** naming the failed source (*"Export incomplete — {source} could not be fetched."*) with a **Retry** action; the export is **never silently incomplete** (a partial file is not saved).
  - **Export All Personal Data (GDPR bundle)**: `GET /users/me/export` — the backend streams the complete JSON bundle with `Content-Disposition: attachment`, downloaded directly. **Rate limited to 5 requests/minute**; on `429` the button disables with a countdown. If Privacy Mode is ON (or the account has little recorded data) the bundle may be (near-)empty — the UI shows a notice (*"Your export contains little or no data — Privacy Mode has not been recording new activity."*) instead of a silently tiny file.
  - The UI labels both actions unambiguously so users always know which export they are triggering.
- **Comprehension Progress**: Visual score tracker charting quiz performance over time.

### 3.2.1 Saved Highlights (`/dashboard/highlights`)
A dedicated page listing the user's saved highlights across all devices (synced via Feature J), fed by `GET /reading/highlights` (paginated, standard envelope):
- **List**: rows show the highlighted text, page title/URL (`page_url`), color chip, `user_note` preview, and `created_at`. Soft-deleted highlights never appear (tombstones are filtered server-side / applied via `/sync/pull`).
- **Jump to source**: a "Open page" action navigates to the source `page_url` (new tab). The web dashboard does **not** re-highlight in-page — that is the extension's job (FE-19); the action is navigation only.
- **Edit note**: inline note editing calls `PATCH /reading/highlights/{id}` with `{ user_note?, color? }` (optimistic update; `409 SYNC_CONFLICT` → standard conflict flow, FE-18). A `404 HIGHLIGHT_NOT_FOUND` (deleted on another device) removes the row and shows a toast.
- **Delete**: per-row delete with a single explicit confirm; calls `DELETE /reading/highlights/{id}` (`204 No Content`), row removed locally; the sync tombstone removes it from other devices.
- **Empty state**: zero highlights (fresh account or filter/page matching nothing — a page beyond `total_pages` returns an empty `items` array, 200 OK, per the §1 pagination convention) renders an illustrated *"No highlights yet. Select text on any page and choose Highlight in the extension."* empty card.
- **State "no longer on page"**: when the extension's re-hydration (FE-19) determines a highlight's anchor text no longer exists on the source page (article updated, SPA removed the passage), that highlight is flagged and the row renders with the muted **"highlight no longer on page"** style — edit note / delete remain available, the "Open page" action still navigates, and the web page never injects markers or re-checks the source DOM itself (re-attachment is extension-owned).
- **Filters**: by date range (`from`/`to`, UTC) and `page_url`; out-of-range `page_size` is rejected with `422` by the backend (never clamped — §1 pagination convention). **The BE contract does not support `from`/`to` on `GET /reading/highlights` (verified through BE-32 — BE-28 extended only `/reading/history`)**: the date-range controls must filter client-side over fetched pages, or be omitted; `page_url` filtering is server-backed today.

### 3.3 Account, Security & Key Vault (`/dashboard/settings`)
The single settings surface — **BYOK key management lives here** (there is no separate `/dashboard/keys` route).
- **BYOK Key Manager**: Add or rotate API keys for Google Gemini, OpenAI, and Anthropic. Upsert is last-write-wins (no conflict dialog). Deleting the **active** provider's key warns that the default provider resets to "None" (subsequent streams fail with `400 NO_ACTIVE_API_KEY`).
- **Change Email**: Requires the **current password** (`PATCH /users/me` with `current_password` and the **`email`** field — the request body has no `new_email` field). On success the account re-enters the unverified state — the UI shows a "Check your inbox" verify-pending notice with a resend action. **Grace semantics (USR-03, Live 2026-12-05)**: the **old email keeps working as the login identity until the new address is verified** — the user is not logged out and the session continues; the notice should make this explicit (*"We sent a verification link to {new_email}. Your current email keeps working until you verify the new one."*). The link confirmed **last** wins — an earlier pending link becomes inert. **Wrong current password (`401 INVALID_CREDENTIALS`)**: an **inline error under the current-password field** (*"The current password is incorrect."*) — the form stays filled (new email preserved), no modal, no form reset; the user corrects the password and resubmits. **Duplicate email (`409 EMAIL_ALREADY_EXISTS`)**: inline error under the email field suggesting sign-in or forgot-password; the form stays filled.
- **Change Password** (`PATCH /users/me/password` — **Live since BE-29**): confirm dialog with current password + new password (+ confirm) fields, per `technical/auth-flow.md` §3.4. Inline errors: `401 INVALID_CREDENTIALS` under the current-password field (*"The current password is incorrect."*, dialog stays filled); `400 NO_PASSWORD_SET` (OAuth-only account) disables the form with guidance to the reset-link flow; `422 VALIDATION_ERROR` shows the BE field-level password rule (8–72 bytes). On success a notice explains that **all other devices were signed out** (BE revokes every session except the current one — the user stays logged in here) — the flow never logs the current device out.
- **Verified Status**: A badge next to the account email — "Verified" (green) or "Unverified" (amber) with an inline **Resend verification** button (3/hour rate limit).
- **Reading Profiles**: Manage pre-set explanation levels mapped to the canonical enum: *ELI5 / Beginner* → `simple`, *Balanced / General* → `standard`, *Academic / Executive* → `expert` (see `state-management.md` — `explanation_level: 'simple' | 'standard' | 'expert'`).
- **Language Selectors**: Two selectors mirroring the extension Options tab — **UI Language** (`ui_language`: `vi`/`en`, default `vi`) and **Translation Language** (`target_language`: single-select, one active, from the 8 supported languages `vi`, `en`, `ja`, `zh`, `ko`, `fr`, `de`, `es`). Both persist via `PATCH /users/me/settings`; unsupported values surface `400 UNSUPPORTED_LANGUAGE`.
- **Personalization Consent**: An opt-in section (default **unchecked**) with the purpose text: *"Allow ReadHead to use your reading history and AI interactions to (a) adjust the explanation level and level of detail to your proficiency, and (b) improve proactive reading suggestions."* Toggling writes `personalization_consent`. **Revoking consent prompts *"Delete personalization-related data?"*** with links to `DELETE /reading/history` and highlight deletion — the prompt never deletes anything by itself; each deletion requires its own explicit confirmation.
- **Consent × Privacy Mode note**: When Privacy Mode is ON and consent is ON, the section displays: *"Privacy Mode is on — new reading data won't be recorded"* while clarifying previously recorded data is still used for personalization (the two flags are independent).
- **GDPR / Privacy Center**: "Delete All History" (`DELETE /reading/history`), "Delete All Conversations" (`DELETE /conversations` — real bulk wipe returning `{deleted_count, skipped_streaming}`), "Export All Personal Data" (`GET /users/me/export`), and "Delete My Account" (`DELETE /users/me`). Each destructive action uses a single explicit confirm dialog stating its exact scope (history only / conversations only — the two scopes always have separate buttons). **Delete My Account additionally requires a password challenge for password accounts**: the confirm dialog collects the account password (`DELETE /users/me` payload `{confirmation: "DELETE_ACCOUNT", password}` — `password` is **REQUIRED for password accounts**, omitted for OAuth-only accounts, which only type the `DELETE` confirmation); a wrong password returns `401 INVALID_CREDENTIALS` (field `password`) and renders an **inline error under the password field** — identical behavior to the change-email current-password error (form preserved, no modal, no reset). History/conversation deletes and exports collect no password (the backend accepts none on those endpoints). Every delete dialog includes the backup disclosure: *"Deleted data may persist in encrypted backups for a limited retention period."* (`FR-HIS-10`). The conversation wipe reports skipped streaming conversations (*"{n} conversation(s) were still streaming and were not deleted."*). After account deletion the user lands on the public **`/goodbye`** page (see below).

---

## 4. Admin Management Portal (`/admin/*`)

### 4.1 System Telemetry & Operational Health (`/admin/telemetry`)
- **Request Volume**: Total AI requests served (last 24 hours / 7 days / 30 days).
- **Provider Distribution**: Pie/Bar chart of provider usage (e.g. 55% Gemini, 30% OpenAI, 15% Claude).
- **Error Breakdown**: Real-time error rate tracking backed by the `error_breakdown` response field — **Rate Limit 429** (`rate_limit`), **Invalid Key 401** (`unauthorized`), **Upstream Timeout 504** (`upstream_timeout`); values are per-timeframe rates (fraction of `total_requests`) parallel to the overall `error_rate`. The field is **Live since BE-27** (the FE still treats absence defensively: if a future contract change omits it, render only the total error rate — never fabricate zeros).
- **Redis Outage (`503 SERVICE_DEGRADED`)**: if the telemetry endpoint returns `503 SERVICE_DEGRADED` (Redis unavailable), the dashboard enters the **"Telemetry temporarily unavailable — try again"** state: keep the last successfully fetched charts dimmed/grayed with a retry banner, never crash the dashboard or render fake zeros. Retries are manual (user clicks "Try again"); the rest of the admin portal stays navigable.
- **Empty instance (no requests yet)**: on a freshly deployed instance `total_requests` may be `0` with empty provider/error series — the dashboard renders explicit zero-state cards (*"No AI requests in this timeframe yet"* + empty-chart placeholders), never a broken chart, a division-by-zero NaN, or a fabricated error. This is a legitimate empty state, distinct from the `503` degradation state above.
- **Strict Privacy Isolation**: Admin views aggregate numeric counters only; no personal user text or prompt content is ever visible to admins.

### 4.2 User Management (`/admin/users`)
- **User Table**: ID, Email, Role (`User` / `Admin` — **display-only column**; there is **no role-change UI** — role management is CLI-only on the backend per BE ADR-019), Full Name, Registration Date, Status (`Active` / `Suspended` / `Banned`). There is no **"Last Active"** column — the backend exposes no last-activity data source for it.
- **Search**: free-text search box wired to the `search` query param (ILIKE over email/full_name — **Live since BE-27**), debounced, composes with the status filter.
- **Actions**: Toggle status (Suspend / Ban / Reactivate), **Send reset link**.
  - There is **no "revoke active sessions" action**: suspend/ban already revoke all of the target's sessions and refresh tokens immediately server-side (BE `PATCH /admin/users/{id}/status` semantics); a separate client action would be a no-op.
- **Self-Row Guard (`400 CANNOT_MODIFY_SELF_STATUS`)**: the status dropdown and status-changing buttons are **disabled on the signed-in admin's own row** — the UI never submits a self-modification. The reset-link action remains available on the own row.
- **Last-Admin Guard (`400 LAST_ADMIN_LOCKOUT` — Live since BE-27)**: suspending/banning the last active administrator is rejected by the backend; on `400 LAST_ADMIN_LOCKOUT` show the toast *"Cannot lock the last active administrator"* and roll the row back to its previous status.
- **Role Revoked Mid-Session (`403 FORBIDDEN_RESOURCE`)**: if an admin call fails with `403` although the user was admin this session, treat the role as revoked — purge admin state, redirect to `/dashboard`, toast *"Your admin access was revoked"* (see §3 of `api/backend-contract.md`).
- **Send Reset Link** (`POST /api/v1/admin/users/{id}/send-reset-link` — **Live since BE-19**):
  - Row-level button with a **confirm dialog**: *"Send a password reset email to {user_email}? They will be able to set a new password via the emailed link."* (Send / Cancel).
  - On success: toast with the neutral confirmation *"If that account exists, a reset link has been sent."* (mirrors the anti-enumeration response — the email is delivered by the backend (Resend); the admin never sees or copies the link, and the toast must not claim delivery as fact).
  - Error handling: `403 FORBIDDEN_RESOURCE` → mid-session role-revocation handling (above); `404 USER_NOT_FOUND` → toast "User no longer exists" (malformed/nonexistent row ID only); `429 RATE_LIMIT_EXCEEDED` → toast with remaining cooldown, button disabled for that row (shared 3/hour per-email cap).
  - No payload body; the target user is identified by the path parameter.

### 4.3 User Feedback & Quality Metrics (`/admin/feedback`)
- **Feedback stream + per-page helpful/unhelpful counts**: the page renders the paginated feedback stream (`GET /admin/feedback`) and shows **helpful / unhelpful counts for the currently loaded page** (client-side tally of the rows in view). There is **no "% satisfaction" metric** — no backend endpoint provides a cross-page satisfaction aggregate. (Cross-page aggregate would require a future BE telemetry extension — **out of MVP scope**; the FE must not compute one from paginated rows, since pagination makes such a number misleading.)
- Categorized problem feedback using the canonical `report_reason` enum: **`inaccurate` | `hallucination` | `harmful` | `other`** (fixed chip/filter list; unknown values from older rows render as `other`).
- **PII masking is defense-in-depth, not primary**: the backend already redacts `comment` server-side before presentation (heuristic PII redaction). The FE applies its own client-side heuristic masking **idempotently**: the regex pipeline runs **once per comment** and the result is marked as processed (e.g. a WeakMap/Set of processed comment IDs) so double-masking can never corrupt text (masking an already-masked snippet must be a no-op — no repeated `*` runs, no double-truncation).

---

## 5. Static Help Center & Documentation (`/docs/*`)
- **Installation Walkthrough**: Step-by-step instructions for loading the extension unpacked (or from Chrome Web Store).
- **BYOK Setup Guide**: How to obtain free API keys from Google AI Studio, OpenAI Platform, and Anthropic Console.
- **Troubleshooting Handbook**: Common network errors, permissions explanations, and privacy FAQ.
- **Privacy FAQ** (additional disclosure line): *"Content you copy out of the extension yourself (via copy-paste, screenshots, or other tools) is outside ReadHead's control and outside the scope of its privacy protections."*
- **Search with no results**: when the docs search matches zero articles, the search area renders an explicit empty state — *"No articles match your search. Try different keywords, or browse the full list in the sidebar."* — never a silently blank results pane.
- **Offline fallback**: the help site is bundled locally (CSP-compliant, no CDN). If the remote docs source is unreachable, the client falls back to the **bundled cached copy** shipped with the build — help is never a dead link when offline (FE-22).
- **Version-drift banner**: when the installed extension's major version is newer than the docs bundle's documented version, the site shows a dismissible banner — *"You are viewing documentation for a previous version."* — so stale guidance is never presented as current (FE-22).

---

## 6. Shared Web States (Web Portal — Loading, Empty & Session Paths)

The loading/empty-state rules previously defined only for the extension surfaces (`ui/extension-surfaces.md` §5) **apply to the Web Portal as well**. Concretely:

- **Skeleton loaders everywhere**: every data-backed view (dashboard metric cards, history table, quiz tables, BYOK vault, admin telemetry/user/feedback tables, settings forms) renders shimmer skeletons while TanStack Query caches are cold — never blank panes, never local placeholder zeros. Each list/table also has the dedicated empty state for its zero-result case ("No usage data", "No quiz data", *"Nothing here yet"* for history, *"No users match"*, *"No feedback yet"* — see the sections above).
- **Session restore on page load (splash until boot completes)**: access tokens live **in-memory only** on the web portal. On first paint of a protected route, the app renders a **splash/loading screen** while the silent boot sequence runs: hydrate the refresh token from storage → `POST /auth/refresh` → `GET /users/me` (fills `authStore.user` incl. `role`). Only then does it render the requested view (or redirect to `/login` if refresh fails). Protected routes **never** flash a login screen mid-restore and never render data before auth resolves; a failed silent refresh redirects to `/login` cleanly (tokens purged).
- **bfcache restore (`pageshow` with `event.persisted`)**: when the browser restores the portal from the back/forward cache, in-memory auth state may be stale (tokens expired or revoked while the page was frozen). On `pageshow` with `persisted: true` the app **re-checks the auth state** (token expiry check / silent refresh if needed) before accepting interactions — a stale restored page never issues authenticated calls with a dead token and never shows protected content from a revoked session.
- **Session terminated mid-session (`401 USER_SUSPENDED`)**: if the signed-in user (including an **admin suspended/banned by another admin while their tab is open**) hits `401 USER_SUSPENDED` on any web call, the shared path applies — **no silent refresh attempt**: purge tokens + cached admin/user state, show the session-terminated notice (*"Your account has been suspended."*), and redirect to `/login` (per `api/backend-contract.md` §3). The same handling covers any protected route, not just admin pages.
- **Catch-all for unmapped error codes**: any error code not mapped in `api/backend-contract.md` §3 renders the generic error banner with the raw `detail` from the response envelope, emits error telemetry (FE-31), never crashes, and never auto-retries (`ADR-09`).

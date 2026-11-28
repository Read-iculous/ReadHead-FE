# Web Dashboard & Help Center Specification — ReadHead-FE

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
  - **OAuth**: "Continue with Google" and "Continue with GitHub" buttons — popup handshake with cancel/deny handling exactly as `technical/auth-flow.md` §4 (cancelled popup → neutral *"Sign-in was cancelled."*, buttons re-enabled, never a stuck spinner).
  - **Loading state**: while a request is in flight the submit and OAuth buttons are disabled with a spinner (no double submission).
  - **Open-redirect allow-list**: any post-login `?redirect=` / `?next=` target is validated against internal routes only (`/dashboard/*`); external origins are ignored and replaced with the default route (`technical/auth-flow.md` §8).
- **`/register`**: Account creation form (name, email, password, confirm), consistent with the Side Panel "Create account" view:
  - **Password strength hint**: live hint checklist (minimum length, mixed case, digit/symbol) — advisory UI only; the backend remains the authority on password policy.
  - **Error states**: `409 EMAIL_ALREADY_EXISTS` → **neutral** anti-enumeration copy suggesting **forgot-password** (*"An account with this email may already exist — try signing in or reset your password."*); field-level `422 VALIDATION_ERROR` messages inline; network/offline states as on `/login`.
  - **Success** → redirect to the `/verify-email` **verify-pending** view ("Check your inbox" + resend-verification, 3/hour rate limit) — never straight into the dashboard.
- **`/verify-email`**: Consumes the verification token (`POST /auth/verify-email`). States: *Verifying…* → *Success* (redirect to `/login`) → *Expired / Invalid* (`400 VERIFICATION_TOKEN_EXPIRED` / `VERIFICATION_TOKEN_INVALID`) → shows a **resend verification** link (rate limit 3/hour) and a "Back to login" link.
- **`/forgot-password`**: Email input → `POST /auth/forgot-password` → always displays the neutral confirmation ("If an account exists…", anti-enumeration) regardless of account existence.
- **`/reset-password`**: Reads `?token=`, accepts new password + confirmation (`POST /auth/reset-password`). States: *Expired / Invalid token* → "Link expired or invalid" with a link back to `/forgot-password`; *Success* → informs the user that **all other devices have been signed out** (BE revokes every session), then redirects to `/login`.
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
| AI Usage Chart | `GET /users/me/usage?period=day|month` — stacked per provider (Gemini / OpenAI / Claude) with a day/month toggle. Renders "No usage data" when token metadata is unavailable |
| Quiz Progress Chart | `GET /quiz/stats?from&to` (the dedicated chart-data endpoint — never derived client-side from paginated history). Renders "No quiz data" for empty ranges |
| Quiz History Table | `GET /quiz` (`page`, `page_size`, `from`, `to`, `domain`, `status` filters). Rows show the score, or **"Not taken"** for `is_submitted: false`; unsubmitted quizzes are read-only with **no retry/retake action** — a new quiz must be generated from the page |
| **Domain Insights card** | `GET /users/me/reading-insights?from&to` |

**Domain Insights card** (below the metric cards): lists only domains with `difficulty_signal != "none"`, each showing the difficulty label (`low` / `medium` / `high`), `avg_quiz_score` with `quiz_trend`, and `assist_request_rate`. The card always carries the disclaimer label *"Suggestions are based on reading behavior and may be inaccurate"* (`FR-PRV-06`). State rules:
- **"Not enough data"**: domains with `has_sufficient_data: false` or `difficulty_signal: "none"` are excluded; with nothing left, the card renders the *"Not enough data yet"* empty state.
- **Consent OFF** (`personalization_consent: false`): insights are replaced by the note *"Turn on personalization to receive better-fit suggestions"* linking to the Privacy Center consent section (§3.3).
- **Privacy Mode ON**: the card shows the note *"New data is not being recorded while Privacy Mode is on"* (previously computed insights still render).
- **Dismiss**: closing the card suppresses it for **24 hours** (persisted locally), then it reappears.

### 3.2 Reading Analytics & History (`/dashboard/history`)
- **Searchable Reading Archive**: View all articles read across devices where ReadHead was used. Rows are `HistoryItem` objects mirroring BE `GET /reading/history` (§7.5 of the BE endpoint spec returns the standard paginated envelope): `id`, `page_url`, `page_title`, `reading_time_seconds`, `created_at`.
- **Filters**: By Date and Domain.
- **Export Capabilities — two distinct kinds, never conflated**:
  - **Export notes** (Markdown `.md`, PDF, JSON): exports highlights, notes, summaries, and chat transcripts — assembled **client-side** from the list endpoints (`GET /reading/highlights`, `GET /conversations/{id}/messages`, `GET /reading/history`); there is no dedicated server endpoint for this. Large exports are assembled in a web worker via `Blob` URL to avoid tab freeze.
  - **Export All Personal Data (GDPR bundle)**: `GET /users/me/export` — the backend streams the complete JSON bundle with `Content-Disposition: attachment`, downloaded directly. **Rate limited to 5 requests/minute**; on `429` the button disables with a countdown. If Privacy Mode is ON (or the account has little recorded data) the bundle may be (near-)empty — the UI shows a notice (*"Your export contains little or no data — Privacy Mode has not been recording new activity."*) instead of a silently tiny file.
  - The UI labels both actions unambiguously so users always know which export they are triggering.
- **Comprehension Progress**: Visual score tracker charting quiz performance over time.

### 3.3 Account, Security & Key Vault (`/dashboard/settings`)
The single settings surface — **BYOK key management lives here** (there is no separate `/dashboard/keys` route).
- **BYOK Key Manager**: Add or rotate API keys for Google Gemini, OpenAI, and Anthropic. Upsert is last-write-wins (no conflict dialog). Deleting the **active** provider's key warns that the default provider resets to "None" (subsequent streams fail with `400 NO_ACTIVE_API_KEY`).
- **Change Email**: Requires the **current password** (`PATCH /users/me` with `current_password`, `new_email`). On success the account re-enters the unverified state — the UI shows a "Check your inbox" verify-pending notice with a resend action.
- **Verified Status**: A badge next to the account email — "Verified" (green) or "Unverified" (amber) with an inline **Resend verification** button (3/hour rate limit).
- **Reading Profiles**: Manage pre-set explanation levels mapped to the canonical enum: *ELI5 / Beginner* → `simple`, *Balanced / General* → `standard`, *Academic / Executive* → `expert` (see `state-management.md` — `explanation_level: 'simple' | 'standard' | 'expert'`).
- **Language Selectors**: Two selectors mirroring the extension Options tab — **UI Language** (`ui_language`: `vi`/`en`, default `vi`) and **Translation Language** (`target_language`: single-select, one active, from the 8 supported languages `vi`, `en`, `ja`, `zh`, `ko`, `fr`, `de`, `es`). Both persist via `PATCH /users/me/settings`; unsupported values surface `400 UNSUPPORTED_LANGUAGE`.
- **Personalization Consent**: An opt-in section (default **unchecked**) with the purpose text: *"Allow ReadHead to use your reading history and AI interactions to (a) adjust the explanation level and level of detail to your proficiency, and (b) improve proactive reading suggestions."* Toggling writes `personalization_consent`. **Revoking consent prompts *"Delete personalization-related data?"*** with links to `DELETE /reading/history` and highlight deletion — the prompt never deletes anything by itself; each deletion requires its own explicit confirmation.
- **Consent × Privacy Mode note**: When Privacy Mode is ON and consent is ON, the section displays: *"Privacy Mode is on — new reading data won't be recorded"* while clarifying previously recorded data is still used for personalization (the two flags are independent).
- **GDPR / Privacy Center**: "Delete All History" (`DELETE /reading/history`), "Delete All Conversations" (`DELETE /conversations` — real bulk wipe returning `{deleted_count, skipped_streaming}`), "Export All Personal Data" (`GET /users/me/export`), and "Delete My Account" (`DELETE /users/me`). Each destructive action uses a single explicit confirm dialog stating its exact scope (history only / conversations only — the two scopes always have separate buttons) — **no password challenge** (the backend accepts no password on these endpoints). Every delete dialog includes the backup disclosure: *"Deleted data may persist in encrypted backups for a limited retention period."* (`FR-HIS-10`). The conversation wipe reports skipped streaming conversations (*"{n} conversation(s) were still streaming and were not deleted."*).

---

## 4. Admin Management Portal (`/admin/*`)

### 4.1 System Telemetry & Operational Health (`/admin/telemetry`)
- **Request Volume**: Total AI requests served (last 24 hours / 7 days / 30 days).
- **Provider Distribution**: Pie/Bar chart of provider usage (e.g. 55% Gemini, 30% OpenAI, 15% Claude).
- **Error Breakdown**: Real-time error rate tracking backed by the `error_breakdown` response field — **Rate Limit 429** (`rate_limit`), **Invalid Key 401** (`unauthorized`), **Upstream Timeout 504** (`upstream_timeout`); values are per-timeframe rates (fraction of `total_requests`) parallel to the overall `error_rate`. The field is **optional until BE-27 lands**: when absent, render only the total error rate — never fabricate zeros.
- **Redis Outage (`503 SERVICE_DEGRADED`)**: if the telemetry endpoint returns `503 SERVICE_DEGRADED` (Redis unavailable), the dashboard enters the **"Telemetry temporarily unavailable — try again"** state: keep the last successfully fetched charts dimmed/grayed with a retry banner, never crash the dashboard or render fake zeros. Retries are manual (user clicks "Try again"); the rest of the admin portal stays navigable.
- **Strict Privacy Isolation**: Admin views aggregate numeric counters only; no personal user text or prompt content is ever visible to admins.

### 4.2 User Management (`/admin/users`)
- **User Table**: ID, Email, Role (`User` / `Admin` — **display-only column**; there is **no role-change UI** — role management is CLI-only on the backend per BE ADR-019), Full Name, Registration Date, Status (`Active` / `Suspended` / `Banned`). There is no **"Last Active"** column — the backend exposes no last-activity data source for it.
- **Search**: free-text search box wired to the `search` query param (ILIKE over email/full_name — **planned — BE-27**), debounced, composes with the status filter.
- **Actions**: Toggle status (Suspend / Ban / Reactivate), **Send reset link**.
  - There is **no "revoke active sessions" action**: suspend/ban already revoke all of the target's sessions and refresh tokens immediately server-side (BE `PATCH /admin/users/{id}/status` semantics); a separate client action would be a no-op.
- **Self-Row Guard (`400 CANNOT_MODIFY_SELF_STATUS`)**: the status dropdown and status-changing buttons are **disabled on the signed-in admin's own row** — the UI never submits a self-modification. The reset-link action remains available on the own row.
- **Last-Admin Guard (`400 LAST_ADMIN_LOCKOUT` — planned BE-27)**: suspending/banning the last active administrator is rejected by the backend; on `400 LAST_ADMIN_LOCKOUT` show the toast *"Cannot lock the last active administrator"* and roll the row back to its previous status.
- **Role Revoked Mid-Session (`403 FORBIDDEN_RESOURCE`)**: if an admin call fails with `403` although the user was admin this session, treat the role as revoked — purge admin state, redirect to `/dashboard`, toast *"Your admin access was revoked"* (see §3 of `api/backend-contract.md`).
- **Send Reset Link** (`POST /api/v1/admin/users/{id}/send-reset-link`):
  - Row-level button with a **confirm dialog**: *"Send a password reset email to {user_email}? They will be able to set a new password via the emailed link."* (Send / Cancel).
  - On success: toast with the neutral confirmation *"If that account exists, a reset link has been sent."* (mirrors the anti-enumeration response — the email is delivered by the backend (Resend); the admin never sees or copies the link, and the toast must not claim delivery as fact).
  - Error handling: `403 FORBIDDEN_RESOURCE` → mid-session role-revocation handling (above); `404 USER_NOT_FOUND` → toast "User no longer exists" (malformed/nonexistent row ID only); `429 RATE_LIMIT_EXCEEDED` → toast with remaining cooldown, button disabled for that row (shared 3/hour per-email cap).
  - No payload body; the target user is identified by the path parameter.

### 4.3 User Feedback & Quality Metrics (`/admin/feedback`)
- Aggregated thumbs-up / thumbs-down satisfaction percentage.
- Categorized problem feedback using the canonical `report_reason` enum: **`inaccurate` | `hallucination` | `harmful` | `other`** (fixed chip/filter list; unknown values from older rows render as `other`).
- **PII masking is defense-in-depth, not primary**: the backend already redacts `comment` server-side before presentation (heuristic PII redaction). The FE applies its own client-side heuristic masking **idempotently**: the regex pipeline runs **once per comment** and the result is marked as processed (e.g. a WeakMap/Set of processed comment IDs) so double-masking can never corrupt text (masking an already-masked snippet must be a no-op — no repeated `*` runs, no double-truncation).

---

## 5. Static Help Center & Documentation (`/docs/*`)
- **Installation Walkthrough**: Step-by-step instructions for loading the extension unpacked (or from Chrome Web Store).
- **BYOK Setup Guide**: How to obtain free API keys from Google AI Studio, OpenAI Platform, and Anthropic Console.
- **Troubleshooting Handbook**: Common network errors, permissions explanations, and privacy FAQ.
- **Privacy FAQ** (additional disclosure line): *"Content you copy out of the extension yourself (via copy-paste, screenshots, or other tools) is outside ReadHead's control and outside the scope of its privacy protections."*

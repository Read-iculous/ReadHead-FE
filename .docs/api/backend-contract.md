# Backend Contract — ReadHead-FE Integration

## 1. Overview
ReadHead-FE connects directly to `ReadHead-BE` (FastAPI). All requests must prefix endpoints with `/api/v1` and supply `Authorization: Bearer <access_token>` in HTTP headers (except public auth routes).

### Response Envelope Conventions
- **Standard Success**: `{"data": {...}, "message": "Optional message"}`
- **List / Paginated**: `{"data": {"items": [...], "total": 100, "page": 1, "page_size": 20, "total_pages": 5}}`
- **Error Response**: `{"detail": "Human-readable error", "code": "ERROR_CODE", "field": null}`
- **Envelope Exceptions**:
  1. `204 No Content`: Empty response body (Logout, Deletions).
  2. `GET /api/v1/health`: Raw JSON object (unwrapped) for monitoring compatibility.
  3. `GET /api/v1/health/live`: Raw JSON object (unwrapped) — liveness probe; **no auth required**.
  4. `POST /api/v1/ai/stream`: Server-Sent Events stream (`text/event-stream`).

---

## 2. API Endpoint Matrix

### 2.1 Authentication (`/api/v1/auth`)
| Method | Endpoint | Payload / Params | Response | Purpose |
|---|---|---|---|---|
| `POST` | `/auth/register` | `{ email, password, full_name }` | `201 Created` `{"data": { id, email, full_name, role, status, created_at }}` | New user registration |
| `POST` | `/auth/login` | `{ email, password }` | `200 OK` `{"data": { access_token, refresh_token, token_type: "bearer", expires_in: 900 }}` — Errors: `401 INVALID_CREDENTIALS`, `403 EMAIL_NOT_VERIFIED` | Email/Password login (blocked until email verified) |
| `POST` | `/auth/oauth/google` | `{ id_token: "google_jwt_identity_token" }` | `200 OK` `{"data": { access_token, refresh_token, token_type: "bearer", expires_in: 900 }}` — Errors: `400 OAUTH_EMAIL_MISSING`, `403 EMAIL_NOT_VERIFIED` | Google OAuth2 sign-in (auto-links if email exists) |
| `POST` | `/auth/oauth/github` | `{ code: "github_auth_code" }` | `200 OK` `{"data": { access_token, refresh_token, token_type: "bearer", expires_in: 900 }}` — Errors: `400 OAUTH_EMAIL_MISSING`, `403 EMAIL_NOT_VERIFIED` | GitHub OAuth2 sign-in |
| `POST` | `/auth/refresh` | `{ refresh_token }` | `200 OK` `{"data": { access_token, refresh_token, token_type: "bearer", expires_in: 900 }}` — Errors: `401 TOKEN_INVALID`, `503 REFRESH_TEMPORARILY_UNAVAILABLE` | Rotate refresh token with 30s grace period |
| `POST` | `/auth/logout` | `{ refresh_token }` | `204 No Content` | Invalidate refresh token session |
| `POST` | `/auth/verify-email` | `{ token: "verification_token" }` | `200 OK` `{"data": { message: "Email verified" }}` — Errors: `400 VERIFICATION_TOKEN_EXPIRED`, `400 VERIFICATION_TOKEN_INVALID` | Confirm email address with token from verification link (Web Portal, public route) |
| `POST` | `/auth/verify-email/resend` | `{ email }` | `200 OK` `{"data": { message: "Verification email sent if account exists" }}` — Errors: `429 RATE_LIMIT_EXCEEDED` (max 3/hour) | Re-send verification email (anti-enumeration: always 200 for existing & non-existing emails) |
| `POST` | `/auth/forgot-password` | `{ email }` | `200 OK` `{"data": null, "message": "If an account exists for that address, a reset link has been sent."}` — Errors: `429 RATE_LIMIT_EXCEEDED`, `422 VALIDATION_ERROR` (malformed email) | Request password reset email (anti-enumeration: always 200 with the identical neutral message and stable timing, whether or not the account exists) |
| `POST` | `/auth/reset-password` | `{ token, new_password }` | `200 OK` `{"data": { message: "Password reset" }}` — Errors: `400 RESET_TOKEN_EXPIRED`, `400 RESET_TOKEN_INVALID` | Set new password using reset link token. **Success revokes ALL sessions for the user** → every device receives `401` on next request |

### 2.2 User Profile & Settings (`/api/v1/users`)
| Method | Endpoint | Payload / Params | Response | Purpose |
|---|---|---|---|---|
| `GET` | `/users/me` | *None* | `200 OK` `{"data": { id, email, full_name, avatar_url, role, status, is_verified, created_at }}` | Fetch current user profile |
| `PATCH`| `/users/me` | `{ current_password, new_email? , full_name?, avatar_url? }` | `200 OK` `{"data": UserPublicObject}` — Errors: `401 INVALID_PASSWORD`, `400 EMAIL_ALREADY_EXISTS`, `429 RATE_LIMIT_EXCEEDED` | Update profile. **Changing email requires `current_password`** and resets `is_verified: false` (BE re-sends verification email) |
| `GET` | `/users/me/usage` | `?period=day\|month` | `200 OK` `{"data": { period, total_tokens, input_tokens, output_tokens, request_count, per_provider: Array<{ provider, tokens, requests }> }}` | Personal AI usage statistics (aggregated; tracked even in Privacy Mode) |
| `GET` | `/users/me/export` | *None* | `200 OK` (JSON GDPR bundle; `Content-Disposition: attachment`) — Errors: `429 RATE_LIMIT_EXCEEDED` | Full GDPR data export bundle (conversations, highlights, history, settings, quizzes) delivered as a downloadable JSON attachment. **Rate limited to 5 requests/minute** — the FE disables the export button with a countdown on `429` |
| `GET` | `/users/me/reading-insights` | `?from=&to=` | `200 OK` `{"data": { items: Array<{ domain, avg_quiz_score, quiz_trend, assist_request_rate, difficulty_signal: "none"\|"low"\|"medium"\|"high", sample_size, has_sufficient_data }> }}` | Per-domain reading insights powering the Web Dashboard **Domain Insights card**. `difficulty_signal` is `"none"` when there is insufficient data; `has_sufficient_data: false` means the FE must render the "Not enough data" state instead of the insight. Requires `personalization_consent` for meaningful suggestions (consent OFF → the card shows a "Turn on personalization" note instead) |
| `DELETE`| `/users/me` | `{ confirmation: "DELETE_ACCOUNT", password }` | `204 No Content` | Delete user account & cascade personal data (`FR-HIS-07`) |
| `GET` | `/users/me/settings` | *None* | `200 OK` `{"data": UserSettingsObject}` | Get reading preferences, dyslexia font, proactive sensitivity |
| `PATCH`| `/users/me/settings` | `Partial<UserSettingsObject>` | `200 OK` `{"data": UserSettingsObject}` | Update reading & accessibility settings |

> [!NOTE]
> **`UserSettingsObject` language & consent fields (BE-decided)**: the settings object carries, in addition to the accessibility/proactive/privacy fields:
> - `ui_language`: `"vi" | "en"` — interface language of all ReadHead surfaces (default `"vi"`). **Independent** from `target_language` (UI language ≠ translation language).
> - `target_language`: `"vi" | "en" | "ja" | "zh" | "ko" | "fr" | "de" | "es"` — the active translation target language (8 supported languages). Unsupported values are rejected with `400 UNSUPPORTED_LANGUAGE`.
> - `personalization_consent`: `boolean` — opt-in consent (default `false`) allowing the backend to use reading history + AI interactions to (a) adapt explanation level/detail to the user's proficiency and (b) improve proactive suggestions. See `ui/web-dashboard.md` §3.3 for the consent UX and revoke flow.
>
> All three fields are part of the `/sync` settings payload and must be applied by the sync client (`technical/state-management.md`).

> [!NOTE]
> **`default_provider` must be nullable**: the FE treats `default_provider` as nullable (`"gemini" | "openai" | "claude" | null`). When the user deletes the active key of the provider currently set as default, the BE resets `default_provider` to `null` (see §2.3 delete-active-key note). BE `UserSettingResponse` currently declares the field non-optional — it **must be made nullable** when the BE implements this reset behavior; a non-null contract would force the FE to fabricate a placeholder value.

### 2.3 BYOK Key Vault (`/api/v1/api-keys` — Feature C)
| Method | Endpoint | Payload / Params | Response | Purpose |
|---|---|---|---|---|
| `GET` | `/api-keys` | *None* | `200 OK` `{"data": Array<{ provider, is_active, key_hint, last_validated_at }>}` | List stored key preview statuses |
| `POST` | `/api-keys` | `{ provider: "gemini"|"openai"|"claude", api_key: "...", set_active: true }` | `201 Created` `{"data": { provider, key_hint, is_active }}` | Upsert BYOK key (atomic replace on valid test, preserves old on failure) |
| `DELETE`| `/api-keys/{provider}` | *None* | `204 No Content` | Remove API key for specific provider |
| `POST` | `/api-keys/{provider}/validate`| *None* | `200 OK` `{"data": { valid: true, message: "Key validated" }}` — Errors: `400 KEY_VALIDATION_FAILED` (provider rejected the key), `502 UPSTREAM_AI_ERROR` (provider outage during validation) | Ping-test stored key against upstream provider |

> [!IMPORTANT]
> **BYOK Contract Notes (BE-decided semantics)**:
> - **Last-Write-Wins**: Upserting a key for an existing provider silently replaces the stored key. There is **no `409 SYNC_CONFLICT`** on `/api-keys` — conflicts are never raised for this resource.
> - **DELETE active key**: Deleting the key whose provider is the current `default_provider` resets `default_provider` to `null`. The next `/ai/stream` request then fails with `400 NO_ACTIVE_API_KEY`.
> - **Out-of-band resource**: `/api-keys` is **NOT part of `/sync/pull`** (Feature J). Clients must fetch `GET /api-keys` separately (e.g. on app boot or after onboarding); do not expect key data in sync payloads.

### 2.4 AI Reading Assistant & Privacy (`/api/v1/ai` — Features E, G, H)
| Method | Endpoint | Payload | Response Type | Purpose |
|---|---|---|---|---|
| `POST` | `/ai/check-sensitive` | `{ text: "..." }` | `200 OK` `{"data": { is_sensitive, detected_types, redacted_preview, blocked_by_policy }}` | Pre-flight scan of 100% outbound text (Feature H). `redacted_preview` is a masked snippet of the offending content (e.g. `"sk-****... found in text"`) for display in the block modal |
| `POST` | `/ai/stream` | `{ task: "explain"|"summarize"|"translate"|"simplify"|"chat", target_language?, conversation_id?, reading_session_id, tab_id, page_url, page_title?, selected_text?, page_content?, content_type?, user_prompt?, provider?, model?, bypass_protection? }` | `text/event-stream` (SSE: `start`, `token`, `citation`, `done`, `error`) | Unified SSE streaming endpoint with tab isolation & disconnect preservation |
| `POST` | `/ai/proactive-suggest` | `{ page_url, paragraph_text, dwell_time_seconds, bypass_protection? }` | `200 OK` `{"data": { has_suggestion, suggestion_type, hint, suggested_action, insight? }}` | Backend-assisted reading cue hint (Feature G). The optional `insight` object (`{ domain_difficulty, suggested_action }`) appears **only when `personalization_consent` is ON**. The backend enforces a daily cap of 2 insight suggestions per domain — once the cap is reached the response omits the `insight` field entirely (the FE must treat it as optional/absent, never null) |
| `POST` | `/ai/feedback` | `{ message_id, rating: "helpful"|"unhelpful", report_reason?, comment? }` | `201 Created` — Errors: `404 MESSAGE_NOT_FOUND`, `422 VALIDATION_ERROR`, `429 RATE_LIMIT_EXCEEDED` | Rate AI response (duplicate atomically updates rating; verifies message ownership). In Privacy Mode messages are ephemeral → the backend returns `404 MESSAGE_NOT_FOUND`; the FE must **hide the feedback widget in Privacy Mode** (see `ui/extension-surfaces.md` §3.4). Invalid `report_reason`/`rating` enum values return `422 VALIDATION_ERROR`. Rate limiting uses the general API bucket |
| `POST` | `/ai/conversations/{id}/bind` | `{ reading_session_id, page_url }` | `200 OK` `{"data": { conversation_id, reading_session_id, is_bound }}` — Errors: `409 CONVERSATION_BUSY`, `400 TAB_CONTEXT_MISMATCH`, `503 SERVICE_DEGRADED` | Explicitly bind the active tab's reading session to an existing conversation. Required when **reopening a conversation from history** or switching active tabs (tab rebind & active isolation). `409 CONVERSATION_BUSY` = the conversation is streaming in another tab; `400 TAB_CONTEXT_MISMATCH` = the conversation's stored `page_url` does not match the inbound one (binding impossible — start a new conversation); `503 SERVICE_DEGRADED` = Redis coordination unavailable |

### 2.5 Comprehension Quizzes (`/api/v1/quiz` — Feature F)
| Method | Endpoint | Payload / Params | Response | Purpose |
|---|---|---|---|---|
| `POST` | `/quiz/generate` | `{ page_url, page_text, bypass_protection? }` | `200 OK` `{"data": { quiz_id, questions: Array<QuizQuestion> }}` | Generate 3-5 multiple-choice questions without answers |
| `POST` | `/quiz/{quiz_id}/submit`| `{ answers: { "question_id": selected_option_index } }` | `200 OK` `{"data": { score, total, review: Array<QuestionReview> }}` | Submit answers for grading (rejects re-submissions with `400 QUIZ_ALREADY_SUBMITTED`) |
| `GET` | `/quiz` | `?page=1&page_size=20&from=&to=&domain=&status=` | `200 OK` `{"data": { items: Array<QuizHistoryItem>, total, page, page_size, total_pages }}` | Paginated quiz history with optional filters: date range (`from`/`to`, UTC, max 366 days), source `domain`, and `status` (`submitted` \| `unsubmitted` \| `all`, default `all`). Each `QuizHistoryItem` includes `id`, `page_url`, `page_title`, `total_questions`, `score`, `is_submitted`, `created_at`, `submitted_at`. Quizzes generated but never submitted appear with `is_submitted: false` (`submitted_at: null`) |
| `GET` | `/quiz/stats` | `?from=&to=` | `200 OK` `{"data": { days: Array<{ date, attempts, avg_score }>, overall: { total_submitted, avg_score } }}` | Aggregated chart data for the Web Dashboard quiz progress view (score trend / accuracy over time within the date range). Only submitted quizzes count as attempts; `avg_score` is the mean of `score / total_questions` (3 decimals); days with no attempts may be returned as zero-attempt entries or omitted — clients must handle both |
| `GET` | `/quiz/{quiz_id}` | *None* | `200 OK` `{"data": QuizDetailObject}` — Errors: `404 QUIZ_NOT_FOUND` | Fetch a single quiz record (questions, review data if submitted). **`404 QUIZ_NOT_FOUND` also covers Privacy-Mode quizzes stored in Redis after their 30-minute TTL expires** — the FE must render a "This quiz is no longer available" state, never a crash |

### 2.6 Conversations, Reading History & Highlights (`/api/v1/conversations` & `/api/v1/reading` — Feature I)
| Method | Endpoint | Payload / Params | Response | Purpose |
|---|---|---|---|---|
| `GET` | `/conversations` | `?page=1&page_size=20&search=keyword` | `200 OK` `{"data": {"items": Array<ConversationSummary>, total}}` | Fetch paginated chat sessions. **Soft-deleted conversations are hidden** — the list filters `is_deleted = FALSE`; tombstones surface only via `/sync/pull` (§2.7) |
| `GET` | `/conversations/{id}/messages`| `?page=1&page_size=50&order=asc` | `200 OK` `{"data": {"items": Array<ChatMessage>, total, page, page_size, total_pages}}` — Errors: `404 CONVERSATION_NOT_FOUND` (soft-deleted parent) | Fetch paginated messages for specific conversation (supports load-more / infinite scroll when reopening an old conversation) |
| `PATCH`| `/conversations/{id}` | `{ title }` | `200 OK` `{"data": { id, title, version, updated_at }}` — Errors: `404 CONVERSATION_NOT_FOUND` | Rename a conversation. Bumps `version`, stamps `updated_at` and emits a sync **update** event (other devices receive the new title via `/sync/pull`). `404` if the conversation is unowned or soft-deleted |
| `DELETE`| `/conversations/{id}` | *None* | `204 No Content` — Errors: `409 CONVERSATION_BUSY` | Soft delete conversation & generate sync tombstone (`FR-HIS-04`). Deleting a conversation that is **currently streaming** returns `409 CONVERSATION_BUSY` |
| `DELETE`| `/conversations` | *None* | `200 OK` `{"data": { deleted_count, skipped_streaming }}` | **Bulk delete all conversations** (full history wipe, `FR-HIS-10`). Conversations currently streaming are skipped (not deleted) and counted in `skipped_streaming`. Tombstones for every deleted conversation are delivered through `/sync/pull` exactly like per-item deletes |
| `POST` | `/reading/history` | `{ page_url, page_title, reading_time_seconds, cached_summary? }` | `201 Created` or `200 OK` (if Privacy Mode) | Record read article (skipped if Privacy Mode or domain blacklisted) |
| `GET` | `/reading/history` | `?page=1&page_size=20&search=keyword` | `200 OK` `{"data": {"items": Array<HistoryItem>, total, page, page_size, total_pages}}` | List browsing & reading history with pagination |
| `GET` | `/reading/history/stats` | `?from=&to=` | `200 OK` `{"data": { articles_count, total_reading_time_seconds, top_domains: Array<{ domain, visits, reading_time_seconds }>, recent: [...] }}` | Aggregated reading statistics for the Web Dashboard overview cards (articles/week, total reading time, top domains, recent documents) — sourced from this endpoint, **never derived client-side from paginated history** |
| `DELETE`| `/reading/history` | *None* | `204 No Content` | Clear full browsing & reading history (`FR-HIS-05`) |
| `GET` | `/reading/highlights` | `?page=1&page_size=20&page_url=...` | `200 OK` `{"data": {"items": Array<HighlightItem>, total, page, page_size, total_pages}}` | Fetch saved highlights on web pages |
| `POST` | `/reading/highlights` | `{ page_url, highlighted_text, user_note?, color? }` | `201 Created` `{"data": HighlightItem}` — Errors: `422 VALIDATION_ERROR` | Save text highlight & personal note. **Limit 200 highlights per page** — creating the 201st returns `422 VALIDATION_ERROR`; the FE warns as the user approaches the limit |
| `PATCH`| `/reading/highlights/{id}` | `{ user_note?, color? }` | `200 OK` `{"data": HighlightItem}` (with `version` incremented) — Errors: `404 HIGHLIGHT_NOT_FOUND` | Edit a highlight's note and/or color. Bumps `version` and emits a sync **update** event (other devices receive the edit via `/sync/pull`). Optimistic-update friendly; `409 SYNC_CONFLICT` follows the standard optimistic-lock path (§3) |
| `DELETE`| `/reading/highlights/{id}` | *None* | `204 No Content` | Soft delete highlight & generate sync tombstone (`version` incremented) |

> [!NOTE]
> **`ConversationSummary` shape (BE-decided)**: `id`, `title`, `page_url`, `created_at`, `updated_at`, and optional `message_count` (server-derived; may be omitted by lightweight list paths). The sync-only fields `version` and `is_deleted` deliberately do **not** appear in this list shape — `is_deleted` is implied `false` because tombstones are filtered out of the list.
>
> **`HistoryItem` shape**: the BE (`GET /reading/history`) returns the standard paginated envelope; item fields mirror what `POST /reading/history` persists — `id`, `page_url`, `page_title`, `reading_time_seconds`, `created_at`.
>
> **Bookmarks are NOT part of this contract**: the backend dropped the bookmark column — the FE exposes no bookmark action anywhere.

### 2.7 Multi-Device Synchronization (`/api/v1/sync` — Feature J)
| Method | Endpoint | Payload / Params | Response | Purpose |
|---|---|---|---|---|
| `POST` | `/sync/pull` | `{ cursor: "OPAQUE_SERVER_CURSOR", limit: 100 }` | `200 OK` `{"data": { updated_conversations, updated_highlights, updated_settings, next_cursor, has_more }}` — Errors: `400 INVALID_SYNC_CURSOR`, `410 CURSOR_EXPIRED` | Pull newer changes & tombstones for conversations, highlights and settings (single combined cursor) |
| `POST` | `/sync/push` | `{ mutations: Array<{ entity_type, action, entity_id, base_version, payload }> }` | `200 OK` or `409 SYNC_CONFLICT` — Errors: `400 INVALID_SYNC_MUTATION` (entire batch rolls back) | Push local mutations with optimistic lock validation |

> [!IMPORTANT]
> **Sync client contract notes (BE-decided semantics)**:
> - **The cursor is an OPAQUE server cursor — do not parse it.** The FE must store and echo `next_cursor` verbatim; it must never decode, construct, or reinterpret the cursor string. Cursor construction/formatting is owned entirely by the backend (Base64url JSON `v: 1` internally, but that is an implementation detail the client must not depend on). Malformed hand-built cursors return `400 INVALID_SYNC_CURSOR`.
> - **`410 CURSOR_EXPIRED` triggers the full resync flow** (see `development/tasks.md` FE-18): the sync client clears the stored cursor, rebuilds the staging cache from a full pull (`cursor: null` → all pages), and **keeps the pending outbox intact** (pending mutations are re-pushed after the resync completes; conflicts are resolved before submission). Tombstones are retained ≥ 30 days server-side before a checkpoint expires.
> - **Batch push is all-or-nothing**: a `409 SYNC_CONFLICT` (or `400 INVALID_SYNC_MUTATION`) fails the **entire batch** — the FE must resolve the conflict (diff modal) and re-push the remaining mutations; nothing is partially applied.
> - **Tombstone-vs-stale-push**: pushing an `update` mutation for a row that has been tombstoned returns `409 SYNC_CONFLICT` with `server_record.is_deleted: true` — the FE must treat this as "deleted elsewhere" (drop the local edit, remove the local row), not as a version conflict to re-apply. Pushing a `create` with an ID that already exists also returns `409`.

### 2.8 Admin Telemetry & Management (`/api/v1/admin` — Role `admin` Only)
| Method | Endpoint | Payload / Params | Response | Purpose |
|---|---|---|---|---|
| `GET` | `/admin/telemetry` | `?timeframe=24h` (`24h` \| `7d` \| `30d`) | `200 OK` `{"data": { total_requests, provider_split, error_rate, error_breakdown, avg_latency_ms }}` — `error_breakdown: { rate_limit, unauthorized, upstream_timeout }` (per-timeframe rates, fraction of `total_requests`; **planned — BE-27**: until it lands the field is absent and only total `error_rate` is reported, so the FE must treat it as optional) | Platform telemetry & health monitoring |
| `GET` | `/admin/users` | `?page=1&page_size=50&status=active&search=keyword` | `200 OK` `{"data": { items: Array<AdminUserView>, total, page, page_size, total_pages }}` — **`search` (planned — BE-27)**: optional case-insensitive partial match (ILIKE) over `email` and `full_name`; composes with `status` (AND) and participates in pagination counters. The FE sends it verbatim — wildcard escaping is backend-owned | View user accounts and activity (server-side email/name search) |
| `PATCH`| `/admin/users/{id}/status` | `{ status: "active" \| "suspended" \| "banned" }` | `200 OK` `{"data": { user_id, new_status }}` — Errors: `403 FORBIDDEN_RESOURCE` (non-admin), `400 CANNOT_MODIFY_SELF_STATUS`, `400 LAST_ADMIN_LOCKOUT` (**planned — BE-27**: suspending/banning the last active administrator is rejected — UI toast *"Cannot lock the last active administrator"*), `404 USER_NOT_FOUND` | Moderate user account status. Suspend/ban revokes all the target's sessions immediately server-side (no separate "revoke sessions" action is needed) |
| `POST` | `/admin/users/{id}/send-reset-link` | *None* | `200 OK` `{"data": null, "message": "If that account exists, a reset link has been sent."}` (anti-enumeration: neutral regardless of target existence/state) — Errors: `403 FORBIDDEN_RESOURCE` (non-admin), `429 RATE_LIMIT_EXCEEDED`, `404 USER_NOT_FOUND` (only for a malformed/nonexistent ID parameter) | Send a password reset email to the given user (Admin Portal "Send reset link" action). Shares the per-email 3/hour cap with `/auth/forgot-password`; the admin never sees or sets the password |
| `GET` | `/admin/feedback` | `?page=1&page_size=50` | `200 OK` `{"data": { items: Array<FeedbackItem>, total, page, page_size, total_pages }}` | View user thumbs up/down and report logs (`report_reason`: `inaccurate` \| `hallucination` \| `harmful` \| `other`) |

> [!NOTE]
> **`GET /admin/audit-logs` (planned — BE-27) is out of FE scope in the MVP**: the backend exposes a paginated admin-only audit trail (who changed which account, when, what outcome), but **no FE UI is built for it** — operators query it directly. The FE neither calls this endpoint nor keeps its data in any store (`technical/state-management.md`).

---

## 3. Error Code Mapping (FE Handling)

Canonical backend error codes the frontend must recognize and route to UI behavior. Envelope shape: `{"detail": "Human-readable error", "code": "ERROR_CODE", "field": null}`.

| HTTP | Code | Raised By | Required FE Handling |
|---|---|---|---|
| `401` | `TOKEN_INVALID` | Any authenticated request; `/auth/refresh` with stale token | Trigger silent refresh; if refresh also fails → purge session, redirect login |
| `401` | `REFRESH_TOKEN_REVOKED` | `/auth/refresh` | Purge local tokens, broadcast `ACTION_PURGE_SESSION`, redirect `/login` |
| `403` | `EMAIL_NOT_VERIFIED` | `/auth/login`, `/auth/oauth/*` (mandatory email verification, Resend-powered). Response body includes `can_resend: true` | **Do not show generic error.** Navigate to the *verify-pending* view ("Check your inbox") with a resend button (rate limit 3/hour countdown) |
| `400` | `VERIFICATION_TOKEN_EXPIRED` | `POST /auth/verify-email` | Show "Link expired" state with resend-verification action (Web Portal public page) |
| `400` | `VERIFICATION_TOKEN_INVALID` | `POST /auth/verify-email` | Show "Invalid link" state with resend-verification action |
| `400` | `RESET_TOKEN_EXPIRED` | `POST /auth/reset-password` | Show "Link expired" state with link to `/forgot-password` |
| `400` | `RESET_TOKEN_INVALID` | `POST /auth/reset-password` | Show "Invalid link" state with link to `/forgot-password` |
| `503` | `REFRESH_TEMPORARILY_UNAVAILABLE` | `/auth/refresh` (Redis outage). Response includes `Retry-After` header | Retry refresh **≤ 2 times** honoring `Retry-After`. **Never replay AI/SSE stream requests.** Exhausting retries → keep draft, show transient "Service temporarily unavailable" banner (no logout) |
| `400` | `KEY_VALIDATION_FAILED` | `POST /api-keys` and `/api-keys/{provider}/validate` — provider rejected the key (wrong/revoked credential). Old stored key is preserved | Inline error on the key field: "The API key was rejected by {provider}. Check the key and try again." Do NOT discard other form data |
| `403` | `UPSTREAM_KEY_INVALID` | **SSE only**: `event: error` code when the provider rejects a stored key mid-stream (`POST /ai/stream`). Distinct from `UPSTREAM_AI_ERROR`; the key is not auto-deleted | Banner: *"API key invalid for {provider} → Open Settings"* (suggests switching provider, `FR-KEY-05`) |
| `502` | `UPSTREAM_AI_ERROR` | `/api-keys/{provider}/validate` during **provider outage** (distinct from `KEY_VALIDATION_FAILED`, which means the key format/credential is wrong) | Show neutral "Provider temporarily unreachable — try validating again later" message; do NOT mark the stored key as invalid |
| `400` | `NO_ACTIVE_API_KEY` | `/ai/stream` after the active key's provider entry was deleted (`default_provider` reset to `null`) | Show "No active API key" badge + deep link to `/dashboard/settings` BYOK vault |
| `400` | `SENSITIVE_DATA_DETECTED` | `/ai/stream`, `/quiz/generate`, `/ai/proactive-suggest` — outbound text contains credentials/keys/PII and the default block policy is active | Open the **block/override modal** (Feature H): show `redacted_preview` of the offending content from `/ai/check-sensitive`, with actions *"Edit & Remove"*, *"Override & Send Anyway"* (sets `bypass_protection: true`; the override is written to the audit log) and *"Cancel"*. Never auto-send. **Mixed-content policy (BE ADR-021, approved 2026-11-29)**: a request containing both sensitive and non-sensitive content is blocked **in its entirety** — no partial-allow or auto-sanitize exists in the MVP; the user must edit/remove the sensitive parts (*"Edit & Remove"*) and **manually resend** — never auto-resubmit |
| `400` | `DOMAIN_BLOCKED_BY_PRIVACY` | Any AI/quiz/reading endpoint called while the active domain is in the user's privacy blacklist | Suppress the request entirely; show the neutral *"ReadHead is disabled on this domain (Privacy Blacklist)"* state. Never offer an inline override — the user must remove the domain from the blacklist in Settings |
| `400` | `UNSUPPORTED_LANGUAGE` | `/ai/stream` (`task: "translate"`) or settings update with a `target_language` outside the 8 supported languages (`vi`, `en`, `ja`, `zh`, `ko`, `fr`, `de`, `es`) | Toast/inline error: *"This translation language is not supported."* Refresh the language selector from the canonical enum |
| `409` | `CONVERSATION_BUSY` | `/ai/stream` — the conversation is actively streaming in another tab session | Modal: *"This conversation is currently streaming in another tab."* (see `api/sse-streaming.md` §2). Do not retry automatically |
| `500` | `PERSISTENCE_FAILED` | `/ai/stream` — backend failed to atomically commit the stream completion and assistant message | Label the turn **"Not saved"**, keep the streamed text visible with a **Copy button** (BE holds no saved copy), and offer a manual Retry that starts a fresh stream |
| `504` | `UPSTREAM_AI_TIMEOUT` | `/ai/stream` — provider took too long to begin streaming | Error state on the bubble: *"The AI provider took too long to respond."* with a manual Retry button; partial text preserved, no auto-retry |
| `404` | `QUIZ_NOT_FOUND` | `GET /quiz/{quiz_id}` — unknown quiz ID, **or a Privacy-Mode Redis quiz whose 30-minute TTL has expired** | Render the "This quiz is no longer available" empty state; purge the stale local quiz cache entry |
| `429` | `STREAM_CONCURRENCY_EXCEEDED` | `/ai/stream` (3rd concurrent stream) | Modal: max 2 simultaneous streams, wait for one to finish |
| `429` | `RATE_LIMIT_EXCEEDED` | `/auth/verify-email/resend`, `/auth/forgot-password`, `PATCH /users/me` (email change) | Disable action button with countdown based on rate limit window (verification resend: 3/hour) |
| `409` | `SYNC_CONFLICT` | `/sync/push` | Open conflict resolution diff modal (Feature J). *Note: never raised for `/api-keys` — last-write-wins applies there*. **Batch pushes are all-or-nothing**: the whole batch fails, resolve the conflict then re-push the remainder. If `server_record.is_deleted: true` the row was deleted elsewhere — drop the local edit instead of re-applying |
| `400` | `TAB_CONTEXT_MISMATCH` | `POST /ai/conversations/{id}/bind` — the conversation's stored `page_url` does not match the inbound tab (binding impossible) | Toast/inline: *"This conversation belongs to a different page and cannot be reopened here."* Offer to start a **new conversation** for the current tab instead; never force the bind |
| `404` | `CONVERSATION_NOT_FOUND` | `GET /conversations/{id}/messages`, `PATCH /conversations/{id}` — unknown ID or soft-deleted conversation (including deletion synced from another device mid-chat) | Show a toast: *"This conversation was deleted."* Lock the chat input, remove the thread from the conversation list, and return to the welcome view — never leave a dead composer |
| `404` | `HIGHLIGHT_NOT_FOUND` | `PATCH /reading/highlights/{id}`, `DELETE /reading/highlights/{id}` — unknown ID, unowned, or already soft-deleted | Remove the local highlight marker and refresh the highlights list (the row was deleted elsewhere via sync) |
| `404` | `MESSAGE_NOT_FOUND` | `POST /ai/feedback` — the target message no longer exists (Privacy Mode messages are ephemeral) | Hide the feedback widget for the turn. **In Privacy Mode the FE must proactively hide the feedback widget** (messages are ephemeral, so feedback can never succeed) — see `ui/extension-surfaces.md` §3.4 |
| `410` | `CURSOR_EXPIRED` | `/sync/pull` — the stored cursor's checkpoint is older than the 30-day tombstone retention | Trigger the **full resync flow**: clear the cursor, rebuild the staging cache from a full pull (`cursor: null`), and keep pending outbox mutations intact for re-push after resync (`FR-SYN-02`, see FE-18) |
| `400` | `INVALID_SYNC_CURSOR` | `/sync/pull` — malformed or hand-built cursor string | Treat as a corrupt cursor: clear the stored cursor and perform a full pull (same recovery as `410 CURSOR_EXPIRED`). The FE must never construct cursors itself — always echo the opaque `next_cursor` |
| `400` | `INVALID_SYNC_MUTATION` | `/sync/push` — a mutation in the batch has an invalid schema, unknown `entity_type`/`action`, or invalid fields. **The entire batch rolls back** | Quarantine the offending mutation (drop it + surface a "sync error" toast with the entity type), then re-push the remaining valid mutations. Never re-send the rejected mutation unmodified |
| `422` | `VALIDATION_ERROR` | Request validation failures across endpoints: `POST /reading/highlights` (200-highlights-per-page limit exceeded), `POST /ai/feedback` (invalid `rating`/`report_reason` enum), `POST /quiz/{id}/submit` (non-integer option index), invalid query param ranges | Render the field-level message from the envelope's `field`; for the highlight limit show a "Highlight limit reached (200 per page)" state; for invalid enums reset the selector to the canonical value and prompt re-submission |
| `401` | `USER_SUSPENDED` | Any authenticated request when the account has been suspended/banned/deleted (Redis revocation marker + authoritative PostgreSQL check; also emitted mid-stream as `event: error`). Distinct from `TOKEN_INVALID`: the credential is fine, the account is not | **No silent refresh** — purge session immediately (tokens + cached admin/user state), broadcast `ACTION_PURGE_SESSION` across tabs, show the session-terminated state (*"Your account has been suspended."*) and redirect to `/login` |
| `403` | `FORBIDDEN_RESOURCE` | Any `/admin/*` endpoint called by a non-admin — either a regular user reaching an admin route, or an **admin whose role was revoked mid-session** (stale `role` in `authStore`) | If `authStore.user.role !== "admin"`: redirect to `/dashboard` with an access-denied toast (identical to the route-guard path). If the user *was* admin this session (first `403` on an admin call): treat it as **role revoked mid-session** — purge admin state (`authStore.role → "user"`), redirect to `/dashboard`, toast *"Your admin access was revoked"* |
| `400` | `CANNOT_MODIFY_SELF_STATUS` | `PATCH /admin/users/{id}/status` with `id == current admin's id` | The FE must not allow this: **disable the status controls on the admin's own row** in the User Management table (never submit). If it is still returned (e.g. stale table data), toast *"Cannot modify your own administrator status"* |
| `400` | `LAST_ADMIN_LOCKOUT` | `PATCH /admin/users/{id}/status` — suspending/banning the **last active administrator** (**planned — BE-27**) | Toast *"Cannot lock the last active administrator"*; keep the row in its previous status (optimistic update rolled back) and leave the status dropdown enabled for other targets |

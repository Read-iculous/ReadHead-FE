# Authentication Flow — ReadHead-FE

> **Luồng hiện tại (2026-12-07, BE-35): extension và backend local dùng `X-User-ID` mặc định, không login/Bearer/refresh.** Khi flag `DEV_USER_ID_AUTH_ENABLED=true`, backend không fallback JWT và không đăng ký `/auth/*`; có 49 API hoạt động. Tài liệu 58 API và các mô tả JWT/OAuth bên dưới bao gồm contract legacy, chỉ bật lại khi flag false + restart. User ID phải tồn tại/active; mode này chỉ dùng ở development. Xem [quickstart](../development/extension-quickstart.md).


> Integration baseline (2026-12-05): [extension backend contract](../api/extension-backend-contract.md) specifies current wire responses and deployment dependencies. Email verification/reset links still require `APP_BASE_URL` callback pages; the extension-only build does not create these automatically. Backend currently validates one Google audience and uses one GitHub client pair.

## Active named-profile flow (2026-12-05)

The default onboarding uses `POST /profiles` with a display name and setup UUID, then stores `{userId, identity, apiOrigin}` in trusted `chrome.storage.local`. Existing session-only identities migrate on hydrate. Names are not authentication or lookup keys. The owner-selected X-User-ID flow remains unchanged for business calls; no JWT/refresh is added. See [shared-backend guide](../development/shared-backend-and-onboarding.md). Sections below describe the legacy target.

## 1. Overview
ReadHead-FE integrates with ReadHead-BE using a **Dual-Token JWT Architecture (Access + Refresh)** supplemented with OAuth2 (Google & GitHub).

```
User Action (Login) 
       │
       ▼
POST /api/v1/auth/login ──────────► ReadHead-BE
       │                                  │
       ◄──────────────────────────────────┘
Returns: { "data": { access_token, refresh_token, token_type: "bearer" } }
       │
       ▼
Stored in:
- Extension: access token **in memory only**; refresh token in `chrome.storage.local`
- Web Portal: access token **in memory only**; refresh token in `localStorage`
```

> [!NOTE]
> **Token storage decision (final)**: the **access token is kept in memory only** (Zustand `useAuthStore`, never persisted); the **refresh token** is persisted in `chrome.storage.local` (extension) / `localStorage` (web portal). **httpOnly cookies are NOT used** — the backend is **Bearer-header only** (`NFR-SEC-19`): every request must attach `Authorization: Bearer <access_token>` explicitly, which a cookie-based flow cannot serve. See §8 for the full rationale and XSS mitigations.

## 2. Token Lifecycle & Interceptor Logic
- **Access Token TTL**: 15 minutes (`expires_in: 900`).
- **Refresh Token TTL**: 30 days.
- **Axios Request Interceptor**:
  - Automatically attaches `Authorization: Bearer <access_token>` to every outbound request to ReadHead-BE.
- **Proactive Refresh Timer**: The client schedules a silent refresh at `expires_in − 120s` (i.e. 13 minutes into the 15-minute window), accounting for 60s server clock drift.
- **Axios Response Interceptor (401 Handling)**:
  - When a 401 Unauthorized status is returned with code `TOKEN_EXPIRED`, the client locks the request queue.
  - Calls `POST /api/v1/auth/refresh` using the stored `refresh_token`.
  - If refresh succeeds: replaces both token values (access token remains in memory) and replays a safe read at most once. Do not automatically replay AI generation or mutation requests.
  - If refresh fails (token revoked or expired): Fires `AUTH_EXPIRED` event to `useAuthStore`.
- **Refresh Temporary Failure (`503 REFRESH_TEMPORARILY_UNAVAILABLE`)**:
  - When the backend's Redis is down, `/auth/refresh` returns `503` with a `Retry-After` header.
  - The client retries refresh **at most 2 times**, honoring the `Retry-After` delay between attempts.
  - The original failed request is **NOT replayed** for AI/SSE stream requests — streams are never auto-restarted by the interceptor.
  - If both retries fail: keep the session tokens and drafts intact, show a transient *"Service temporarily unavailable — your session is safe"* banner (no forced logout).
- **Login on Unverified Account (`403 EMAIL_NOT_VERIFIED`)**:
  - Email/password login is **blocked** until the account's email is verified (mandatory Resend-powered verification).
  - On `403 EMAIL_NOT_VERIFIED` (response includes `can_resend: true`), the client does not show a generic error: it transitions the login view to the **verify-pending** state (see §4).

## 3. Email Verification & Password Reset (FE Flow)

### 3.1 Verify-Pending View (after Register / blocked Login)
- Shown after successful registration, after `403 EMAIL_NOT_VERIFIED` on login, and after an email change (`PATCH /users/me`).
- Copy is a **neutral "Check your inbox"** message — displayed identically whether or not the email exists (anti-enumeration, see §8).
- Contains:
  - The submitted email address with an "Edit email" affordance back to the login form.
  - A **Resend verification** button with a countdown locked to the backend rate limit (**3 requests/hour**). After `429 RATE_LIMIT_EXCEEDED`, the button shows the remaining cooldown.

### 3.2 Public Verify Page (Web Portal: `/verify-email`)
- Reads the `token` query parameter and calls `POST /auth/verify-email`.
- States: *Verifying…* → *Success* (redirect to `/login` with a "You can now sign in" toast) → *Expired* (`400 VERIFICATION_TOKEN_EXPIRED`) or *Invalid* (`400 VERIFICATION_TOKEN_INVALID`) → show a resend-verification link.
- This route is public (no `RequireAuth` guard).

### 3.3 Forgot / Reset Password Flow
- `/forgot-password` (public): email input → `POST /auth/forgot-password` → always shows a neutral confirmation screen ("If an account exists for this address, a reset link has been sent").
- `/reset-password?token=...` (public): new password + confirm fields → `POST /auth/reset-password`.
  - `400 RESET_TOKEN_EXPIRED` / `400 RESET_TOKEN_INVALID` → "Link expired or invalid" state with a link back to `/forgot-password`.
  - On success: toast explains **all other devices have been logged out** (BE revokes every session), then redirects to `/login`.
- **Revoke-All Handling (client side)**: Any device of that user receives `401` on its next request → the standard interceptor path purges local state and redirects to `/login` (no special-case needed, but the login screen may show "Your password was changed — please sign in again").

### 3.4 Change Password Flow (Settings, `PATCH /users/me/password` — Live since BE-29)
- **Trigger**: the Account settings surface (Web Portal `/account` per [FE Spec v2](../ui/fe-spec-v2.md) §4.1 — per the 2026-12-07 restructure the extension no longer embeds an account surface; management is web-only). A **confirm dialog** collects `current_password` + `new_password` (+ confirm field) and submits `PATCH /api/v1/users/me/password` with `{ current_password, new_password }` (BE §3.9).
- **States**:
  - *Inline `401 INVALID_CREDENTIALS`*: wrong current password → inline error under the current-password field (*"The current password is incorrect."*); the dialog stays open with all values except the current password preserved — no modal reset, the user corrects and resubmits.
  - *`400 NO_PASSWORD_SET`*: the account is OAuth-only (social sign-in, no password) → the change-password form is disabled with an explanation that the account signs in via a social provider, plus a link/guide to the **reset-link flow (§3.3 / BE §9.5)** to set a first password.
  - *`422 VALIDATION_ERROR`*: the new password violates BE rules (8–72 bytes, no NUL) → inline field-level message; nothing is submitted until valid.
  - *Success*: toast/notice explaining that **all other devices have been signed out** — BE revokes every session **except the current one** (reason `security`), so the user stays logged in on the device that performed the change and simply continues; other devices hit `401` and take the standard purge → `/login` path (§3.3 revoke-all handling).

## 4. OAuth2 Popup Flow for Chrome Extension
- Extension invokes `chrome.identity.launchWebAuthFlow`.
- Redirect URL: `https://<extension-id>.chromiumapp.org/oauth2`.
- **Google: always request the account chooser** — the Google sign-in URL includes `prompt=select_account` so Google never silently reuses the last-signed-in account; the user explicitly picks (or adds) an account on every sign-in. This prevents accidental sign-in with a wrong/previously-used Google account on shared machines.
- GitHub has no equivalent `select_account` parameter — the authorization request includes `allow_signup=true`; to switch accounts the user signs out of GitHub in the browser (documented in the Help Center troubleshooting).
- Exchanges token / authorization code with `POST /api/v1/auth/oauth/google` or `POST /api/v1/auth/oauth/github`.

### 4.1 Popup Cancel / Deny & Failure Handling
- **User closes the popup or denies consent**: `chrome.identity.launchWebAuthFlow` invokes its callback with `chrome.runtime.lastError` set. The client detects `lastError.message` (contains `Authorization page could not be loaded` / user-closed patterns) and:
  - Returns the user to the login form with a neutral message: *"Sign-in was cancelled. You can try again at any time."*
  - Never crashes, never leaves a spinner running, and re-enables the OAuth buttons immediately.
- **Backend failure after popup success** (OAuth code/token obtained but the POST exchange fails, e.g. network drop or `500`):
  - The popup is already closed; the client keeps the user on the login form with an inline error: *"Couldn't complete sign-in. Please try again."*
  - The obtained authorization code is **single-use and discarded** — a retry requests a fresh code via a new popup. No partial auth state is persisted.
- **OAuth Error Mapping**:
  - `403 EMAIL_NOT_VERIFIED` → transition to verify-pending view (same as password login; `can_resend: true` triggers the resend option).
  - `400 OAUTH_EMAIL_MISSING` → inline message: the provider account has no email address to link; ask the user to use email/password sign-up.
  - `401 TOKEN_INVALID` → the identity token was rejected; show a neutral error and reset the form.

## 5. SSE Streams & Token Expiry (Auth at Handshake Only)
- The SSE connection is opened with a standalone `fetch` call (not the Axios instance), so **no response interceptor wraps it**: authentication happens **only at the HTTP handshake**.
- If the access token expires **while a stream is open**, the backend does **not** cut the stream mid-flight; the client must not attempt mid-stream re-authentication.
- Consequence for implementation: check token validity (`expires_in` window) before initiating a stream; if the proactive refresh is in-flight, wait for it before opening the stream. A `401` on the stream handshake itself is handled by the caller (abort + refresh + single manual retry), not by the shared interceptor.

## 6. Draft Preservation on Expiry (SRS FR-ACC-06)
- When a session expires during active reading or composition:
  - The current in-progress question or prompt is **never discarded**.
  - It is serialized to `chrome.storage.local` under the unified draft key **`draft_${hash(page_url)}`** (see `knowledge/known-issues.md` §8 — the key derives from `page_url` only so the draft survives `Ctrl+Shift+T` restore; `reading_session_id` is stored inside the draft value, never in the key).
  - The UI presents a lightweight re-authentication modal.
  - Upon successful login, the draft is restored to the input box with an indicator.

## 7. Multi-Account Isolation & Storage Purge Protocol (`FR-ACC-04`)
To prevent cross-account data leaks when switching user accounts on the same browser:
1. **Local Storage Wipe**: On `logout()` or account switch, the client immediately removes `access_token`, `refresh_token`, all `draft_*` keys, and `cached_article_context` from `chrome.storage.local` and `sessionStorage` — **plus the IndexedDB outbox (`sync_outbox`, including its stored sync cursor)** so queued mutations and the checkpoint of the previous account never leak into the next session (matches the FE-17 `sessionPurgeService` wipe list; see `knowledge/known-issues.md` §7).
2. **Context Broadcast**: The Background Service Worker broadcasts an internal runtime message `ACTION_PURGE_SESSION` to all open Side Panels, Popups, and Content Scripts.
   - **Worker-driven sign-out & account switch (L8, 2026-12-16):** the worker itself signs the extension out when the portal sends `READHEAD_LOGOUT` for the same account (portal logout, account deletion, first password set — `ui/web-dashboard.md` §2.6), and purges user A's data when a verified handoff arrives for **another** account (the incoming account's refresh token is carried across that purge). It wipes storage itself, then broadcasts `ACTION_PURGE_SESSION` with `storageDone: true` — pages reset in-memory state only (a second storage purge would race the new account's settings/refresh writes) — and relays the purge to content scripts with `tabs.sendMessage` (a worker never receives its own runtime broadcasts). Open panels follow identity changes through `watchIdentityChanges()` (a `chrome.storage` watcher on the identity key), so nothing has to be open for the sign-out to take effect.
   - **Extension sign-out is local only:** the extension shares the portal's server session (same `sid`), so "Đăng xuất" in the extension never calls `/auth/logout`; the worker drops its in-memory access token on any surface's purge. Cross-device revocation (a session revoked elsewhere) is still detected only through the extension's own session-ending errors.
3. **State Invalidation**: All Zustand global stores (`useAuthStore`, `useTabContextStore`, `useSettingsStore`) are reset to initial empty states, and in-flight fetch requests are cancelled via `AbortController`.
4. **UI Redirect**: Open extension panels redirect immediately to the `/login` view.
5. **`401 REFRESH_TOKEN_MISMATCH` on logout** (`/auth/logout` — the submitted refresh token belongs to another session/user; rotation alone is not a mismatch; BE contract §3): treat the response as a **successful local logout** — run the full purge above and complete the sign-out flow. Never block the user on logout and never retry with a different token. (BE status, updated 2026-12-05: the backend now returns **`401 REFRESH_TOKEN_MISMATCH`** — uniform anti-enumeration 401, **Live since BE-32**; undecodable tokens keep `401 TOKEN_INVALID`. The FE treats either reply as success.)

## 8. Security Considerations
- **Token Storage (final decision — no httpOnly cookies)**:
  - **Access token: in memory only** (Zustand `useAuthStore` in the UI document context) — never written to any persistent storage, never readable after a crash/restart; the 15-minute TTL bounds exposure.
  - **Refresh token: persisted** in `chrome.storage.local` (extension) / `localStorage` (web portal) — required for silent refresh across MV3 service-worker restarts and page reloads.
  - **Why not httpOnly cookies**: the ReadHead-BE API is **Bearer-header only** (`NFR-SEC-19`) — every request must explicitly attach `Authorization: Bearer <access_token>`; a cookie-based transport is not supported by the backend, so "prefer httpOnly cookie where supported" is not an option for this client.
  - **XSS mitigations that make localStorage- refresh acceptable**: strict CSP (`script-src 'self'` — no inline/eval, MV3-enforced for the extension), **zero raw `innerHTML`** (React auto-escaped interpolation only; any `dangerouslySetInnerHTML` must go through DOMPurify), tokens never rendered into the DOM or logged to console, and the purge protocol (§7) wipes the persisted refresh token on logout/suspension.
- **Anti-Enumeration UX**: "Check your inbox" confirmations for verification resend and forgot-password are **identical for existing and non-existing accounts** (backend always returns `200 OK`); the UI never reveals whether an email is registered.
- **Open-Redirect Protection**: After email verification or password reset, the client validates any post-flow redirect target against an **allow-list of internal routes** (`/login`, `/dashboard/*`). Arbitrary `?redirect=` / `?next=` parameters pointing to external origins are ignored and replaced with the default route.
- **Token / Link Parameter Hygiene (XSS)**:
  - Verification and reset tokens are read from `window.location.search`, passed only as JSON request bodies, and never injected into HTML, `dangerouslySetInnerHTML`, or `document.write`.
  - All link-related query parameters are treated as untrusted input; rendered messages use React text interpolation (auto-escaped) and any URL display is sanitized.
  - After a verification/reset token is consumed, the token is stripped from the visible URL (via `history.replaceState`) so it does not persist in browser history or referrer leakage.

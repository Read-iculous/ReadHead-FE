# Authentication Flow — ReadHead-FE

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
- Extension: `chrome.storage.local` (encrypted session sync)
- Web Portal: `localStorage` / Secure Cookie
```

## 2. Token Lifecycle & Interceptor Logic
- **Access Token TTL**: 15 minutes (`expires_in: 900`).
- **Refresh Token TTL**: 30 days.
- **Axios Request Interceptor**:
  - Automatically attaches `Authorization: Bearer <access_token>` to every outbound request to ReadHead-BE.
- **Proactive Refresh Timer**: The client schedules a silent refresh at `expires_in − 120s` (i.e. 13 minutes into the 15-minute window), accounting for 60s server clock drift.
- **Axios Response Interceptor (401 Handling)**:
  - When a 401 Unauthorized status is returned with code `TOKEN_EXPIRED`, the client locks the request queue.
  - Calls `POST /api/v1/auth/refresh` using the stored `refresh_token`.
  - If refresh succeeds: Replaces stored `access_token` and replays the original failed request seamlessly.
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

## 4. OAuth2 Popup Flow for Chrome Extension
- Extension invokes `chrome.identity.launchWebAuthFlow`.
- Redirect URL: `https://<extension-id>.chromiumapp.org/oauth2`.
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
  - It is serialized to `chrome.storage.local` under `pending_prompt_draft`.
  - The UI presents a lightweight re-authentication modal.
  - Upon successful login, the draft is restored to the input box with an indicator.

## 7. Multi-Account Isolation & Storage Purge Protocol (`FR-ACC-04`)
To prevent cross-account data leaks when switching user accounts on the same browser:
1. **Local Storage Wipe**: On `logout()` or account switch, the client immediately removes `access_token`, `refresh_token`, all `draft_*` keys, and `cached_article_context` from `chrome.storage.local` and `sessionStorage`.
2. **Context Broadcast**: The Background Service Worker broadcasts an internal runtime message `ACTION_PURGE_SESSION` to all open Side Panels, Popups, and Content Scripts.
3. **State Invalidation**: All Zustand global stores (`useAuthStore`, `useTabContextStore`, `useSettingsStore`) are reset to initial empty states, and in-flight fetch requests are cancelled via `AbortController`.
4. **UI Redirect**: Open extension panels redirect immediately to the `/login` view.

## 8. Security Considerations
- **Token Storage**:
  - Extension: JWT access/refresh tokens live **only** in `chrome.storage.local` (never `localStorage` of web pages, never cookies readable by content scripts).
  - Web Portal: prefer `httpOnly` secure cookies where the deployment supports it; if `localStorage` is used, tokens are never rendered into the DOM or logged to console.
- **Anti-Enumeration UX**: "Check your inbox" confirmations for verification resend and forgot-password are **identical for existing and non-existing accounts** (backend always returns `200 OK`); the UI never reveals whether an email is registered.
- **Open-Redirect Protection**: After email verification or password reset, the client validates any post-flow redirect target against an **allow-list of internal routes** (`/login`, `/dashboard/*`). Arbitrary `?redirect=` / `?next=` parameters pointing to external origins are ignored and replaced with the default route.
- **Token / Link Parameter Hygiene (XSS)**:
  - Verification and reset tokens are read from `window.location.search`, passed only as JSON request bodies, and never injected into HTML, `dangerouslySetInnerHTML`, or `document.write`.
  - All link-related query parameters are treated as untrusted input; rendered messages use React text interpolation (auto-escaped) and any URL display is sanitized.
  - After a verification/reset token is consumed, the token is stripped from the visible URL (via `history.replaceState`) so it does not persist in browser history or referrer leakage.

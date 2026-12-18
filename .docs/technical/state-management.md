# State Management — ReadHead-FE

> **Luồng hiện tại (2026-12-07, BE-35): extension và backend local dùng `X-User-ID` mặc định, không login/Bearer/refresh.** Khi flag `DEV_USER_ID_AUTH_ENABLED=true`, backend không fallback JWT và không đăng ký `/auth/*`; có 49 API hoạt động. Tài liệu 58 API và các mô tả JWT/OAuth bên dưới bao gồm contract legacy, chỉ bật lại khi flag false + restart. User ID phải tồn tại/active; mode này chỉ dùng ở development. Xem [quickstart](../development/extension-quickstart.md).


## Active extension storage

- `chrome.storage.local.readhead_user_session`: current `{userId, identity, apiOrigin}`; trusted contexts only, survives restart. Old session-only connections migrate while the old session still exists.
- `chrome.storage.local.readhead_extension_enabled`: device-wide master switch, default ON, survives restart and identity changes. It is not a backend setting shared with other users.
- `chrome.storage.session.rh_*`: transient context/revisions/proactive activation; cleared on identity disconnect. Chat/private quiz contents stay in memory.
- Pausing cancels AI network requests and unmounts the reading surface. Re-enabling never replays a request; same-owner chat workspace remains in memory. No persistent offline chat/quiz recovery is claimed.

The matrix below is the broader roadmap, not a claim that all persistence modes are implemented.

## 1. State Classification Matrix

| Category | Storage / Tool | Examples | Scope & Lifetime |
|---|---|---|---|
| **Server State** | TanStack Query v5 | User profile, conversation list, BYOK key status, comprehension quiz history | Async, cached in-memory with automatic background stale revalidation |
| **Global Client State** | Zustand | Active `tabId`, active selection text, sidepanel drawer open/close, dark/light theme | Synchronous in-memory, reactive across components |
| **Persistent Local State** | `chrome.storage.local` / `localStorage` | JWT tokens, local unsent drafts, user offline settings, domain blacklist | Survives browser / extension restarts |
| **Session Cache** | `chrome.storage.session` / `sessionStorage` | Ephemeral tab DOM context, temporary pre-flight inspection cache | Cleared when the browser session ends **or the extension reloads/updates** (chrome.storage.session does not survive extension generations) |
| **Local Component State** | `useState` / `useReducer` | Form input values, dropdown open states, animation timers | Component lifecycle only |

## 2. Zustand Store Definitions

### `useAuthStore`
```ts
interface AuthState {
  user: UserProfile | null;            // role/status come from GET /users/me — never set client-side
  isAuthenticated: boolean;
  isLoading: boolean;
  setAuth: (user: UserProfile, tokens: AuthTokens) => void;
  logout: () => void;
}
```

> [!NOTE]
> **Admin role & mid-session revocation**: the `role` field on `authStore.user` is sourced **exclusively from `GET /users/me`** (at login, refresh and app boot) and gates the `RequireAdmin` route guard (`/admin/*`, FE-20). The backend can revoke the admin role at any time (role management is CLI-only, BE ADR-019) while an admin tab stays open. When the first admin API call returns `403 FORBIDDEN_RESOURCE`, the client treats it as **role revoked mid-session**: set `authStore.user.role → "user"`, purge all cached admin server state (TanStack Query admin caches), redirect to `/dashboard` and toast *"Your admin access was revoked"*. No background role polling is performed in the MVP — the first `403` is the revocation signal.
>
> **`GET /admin/audit-logs` is not part of FE state in the MVP**: the endpoint is Live (admin-only, paginated, **Live since BE-27**) but the FE builds no UI for it and keeps none of its data in any store.

### `useTabContextStore`
```ts
interface TabContextState {
  activeTabId: number | null;
  activeUrl: string;
  extractedArticle: ExtractedArticle | null;
  selectedText: string;
  activeDraft: string;
  setActiveTab: (tabId: number, url: string) => void;
  setExtractedArticle: (article: ExtractedArticle) => void;
  setSelectedText: (text: string) => void;
  setActiveDraft: (draft: string) => void;
}
```

### `useSettingsStore`
```ts
interface AccessibilityProfile {
  dyslexia_font: boolean;
  font_size_delta: number;
  line_spacing: number;
  bionic_reading: boolean;
  high_contrast: boolean;
}
// Note: the BE settings model carries no letter-spacing field, and the FE must not
// invent settings fields the backend cannot persist.

interface SettingsState {
  default_provider: 'gemini' | 'openai' | 'claude' | null;
  default_model: string;
  target_language: 'vi' | 'en' | 'ja' | 'zh' | 'ko' | 'fr' | 'de' | 'es';
  ui_language: 'vi' | 'en';
  explanation_level: 'simple' | 'standard' | 'expert';
  proactive_assistance_enabled: boolean;
  proactive_sensitivity: 'low' | 'medium' | 'high';
  data_protection_mode: boolean;
  privacy_mode_enabled: boolean;
  accessibility_profile: AccessibilityProfile;
  // BE-38 (Live): on-demand re-render (pretext overlay) — full pretext param
  // surface, verbatim; gates the on-page Re-render button, never auto-applies.
  rerender_enabled?: boolean;
  rerender_config?: RerenderConfig;
  updateSettings: (partial: Partial<SettingsState>) => void;
}
```

> [!NOTE]
> **`default_provider` is nullable** (matches backend contract §2.2): when the user deletes the active key of the provider currently set as default, the BE resets `default_provider` to `null` — the FE stores and renders `"gemini" | "openai" | "claude" | null`, never fabricating a placeholder provider.

> [!NOTE]
> **Language fields are synced**: `ui_language` and `target_language` are part of the cloud settings object — they are carried in the `/sync` settings payload (the sync push/pull settings mutation shares the PATCH normalization helper per BE `endpoints.md` §3.4). Any surface (Popup badge, Options selectors, Web Dashboard) must re-render reactively when a synced value arrives. `ui_language` (interface language, default `vi`) is independent from `target_language` (translation target, 8 supported languages). `personalization_consent` was REMOVED from the schema entirely (migration `0019_drop_consent`, owner decision 2026-12-18 — the gated insight-enrichment feature was removed with it). BE-38 adds the synced `rerender_enabled` + `rerender_config` (on-demand re-render, ADR-024).

### `useOnboardingStore`
Tracks the First-Run Onboarding Wizard (FE-25). **The `onboarding_completed` flag is local-only** — persisted to `chrome.storage.local` and explicitly **excluded from cloud sync** (`/sync` payloads never contain it). Reinstalling on a new machine re-runs the wizard (with an existing-user fast-path via `GET /users/me` + `GET /api-keys`).
```ts
interface OnboardingState {
  step: number;
  completedSteps: number[];
  onboarding_completed: boolean; // chrome.storage.local ONLY — never synced
  goToStep: (step: number) => void;   // persists progress on every transition (MV3 SW may die in ~30s)
  complete: () => void;               // sets onboarding_completed: true locally
}
```

### `useSyncStatusStore`
Tracks connectivity and sync health for **Feature J (multi-device sync indicators, offline indicator)**. It is a thin, derived-status store: it holds no sync data itself, only the signals the UI needs to render connectivity feedback. State is updated exclusively by three infrastructure collaborators — the **`networkMonitor`** (flips `isOnline` on `online`/`offline` browser events), the **`outboxQueue`** (keeps `outboxCount` in step with pending queued mutations in the IndexedDB outbox) and the **`syncClient`** (sets `lastSyncedAt` after every successful `/sync` exchange and raises `conflictPending` when the server reports a conflict that requires user resolution). These three services are planned in `development/tasks.md` — `src/shared/services/networkMonitor.ts` under **FE-17** (offline resilience) and `src/shared/services/syncClient.ts` + `src/shared/services/outboxQueue.ts` under **FE-18** (sync client & offline outbox; see also `development/implementation-status.md`). Consumers: the **offline banner** (shown whenever `isOnline === false`) and the **sync indicator** (e.g. "Synced 2 min ago" / "3 changes pending" / "Conflict needs review"). **Assigned UI consumers (updated per FE Spec v2, 2026-12-07)**: the **sync chip in the chat surface header** (FE-12/FE-34 — bubble mode or side panel) renders *"Synced Xm ago" / "N pending" / "Conflict"* reactively. The simplified Action Popup (FE-41 — master switch + homepage button only) **no longer renders a sync status row**.
```ts
interface SyncStatusState {
  isOnline: boolean;            // from networkMonitor (online/offline events)
  outboxCount: number;          // from outboxQueue — pending mutations awaiting push
  lastSyncedAt: number | null;  // from syncClient — epoch ms of the last successful sync
  conflictPending: boolean;     // from syncClient — a sync conflict awaits user resolution
}
```

## 3. Sync & Offline Resilience Notes

> [!IMPORTANT]
> **Cursor is opaque**: the sync client stores and echoes the server's `next_cursor` verbatim — it **never parses, decodes, constructs, or repairs** the cursor string. Cursor formatting is backend-owned; malformed hand-built cursors return `400 INVALID_SYNC_CURSOR`. A `410 CURSOR_EXPIRED` (checkpoint older than 30-day tombstone retention) triggers the full resync flow: clear cursor → staging-cache rebuild from a full pull → keep pending outbox mutations and re-push after resync (FE-18).

> [!IMPORTANT]
> **Outbox eviction is refuse-to-queue (`FR-SYN-02`)**: when the IndexedDB outbox (`sync_outbox`, max 500) is full, **new mutations are rejected at enqueue time** — mutations are blocked with a strong warning banner and a capacity indicator. There is **no FIFO silent drop** of already-queued user work; the user stays in control of what is kept.

> [!NOTE]
> **Draft store limits (FE-17)**: prompt drafts in `chrome.storage.local` expire after **30 days (TTL)**, keep at most the **50 most recently used drafts (LRU eviction)**, and surface a warning as the **10MB `chrome.storage.local` quota** (Chrome ≥ 114) approaches. Drafts persist across extension updates (re-injection) because `chrome.storage.local` survives the update. Draft keys use the unified scheme **`draft_${hash(page_url)}`** (see `knowledge/known-issues.md` §8) — `reading_session_id` lives in the value, not the key.

> [!IMPORTANT]
> **Auth gate & login rule (FE-05)**: there is **no guest mode** — 100% of users must sign in. Unauthenticated users may only read public routes (`/docs/*`, `/login`, `/register`, verify/reset flows); the onboarding wizard starts at the Auth step and cannot progress past it without signing in. All other surfaces (AI calls, dashboard, sync, settings editing, BYOK vault) are blocked with sign-in prompts, and any stray `401` redirects to `/login` (no retry storm). Settings are fetched from the cloud profile after login (`GET /users/me/settings` / `/sync/pull`); there is no pre-login local state to merge.

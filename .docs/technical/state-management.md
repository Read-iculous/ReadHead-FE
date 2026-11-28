# State Management — ReadHead-FE

## 1. State Classification Matrix

| Category | Storage / Tool | Examples | Scope & Lifetime |
|---|---|---|---|
| **Server State** | TanStack Query v5 | User profile, conversation list, BYOK key status, comprehension quiz history | Async, cached in-memory with automatic background stale revalidation |
| **Global Client State** | Zustand | Active `tabId`, active selection text, sidepanel drawer open/close, dark/light theme | Synchronous in-memory, reactive across components |
| **Persistent Local State** | `chrome.storage.local` / `localStorage` | JWT tokens, local unsent drafts, user offline settings, domain blacklist | Survives browser / extension restarts |
| **Session Cache** | `chrome.storage.session` / `sessionStorage` | Ephemeral tab DOM context, temporary pre-flight inspection cache | Cleared when browser session closes |
| **Local Component State** | `useState` / `useReducer` | Form input values, dropdown open states, animation timers | Component lifecycle only |

## 2. Zustand Store Definitions

### `useAuthStore`
```ts
interface AuthState {
  user: UserProfile | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  setAuth: (user: UserProfile, tokens: AuthTokens) => void;
  logout: () => void;
}
```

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

interface SettingsState {
  default_provider: 'gemini' | 'openai' | 'claude';
  default_model: string;
  target_language: 'vi' | 'en' | 'ja' | 'zh' | 'ko' | 'fr' | 'de' | 'es';
  ui_language: 'vi' | 'en';
  personalization_consent: boolean;
  explanation_level: 'simple' | 'standard' | 'expert';
  proactive_assistance_enabled: boolean;
  proactive_sensitivity: 'low' | 'medium' | 'high';
  data_protection_mode: boolean;
  privacy_mode_enabled: boolean;
  accessibility_profile: AccessibilityProfile;
  updateSettings: (partial: Partial<SettingsState>) => void;
}
```

> [!NOTE]
> **Language & consent fields are synced**: `ui_language`, `personalization_consent`, and `target_language` are all part of the cloud settings object — the `/sync` pull payload carries all three, and any surface (Popup badge, Options selectors, Web Dashboard) must re-render reactively when a synced value arrives. `ui_language` (interface language, default `vi`) is independent from `target_language` (translation target, 8 supported languages); `personalization_consent` defaults to `false` and is an opt-in flag independent from `privacy_mode_enabled`.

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

## 3. Sync & Offline Resilience Notes

> [!IMPORTANT]
> **Cursor is opaque**: the sync client stores and echoes the server's `next_cursor` verbatim — it **never parses, decodes, constructs, or repairs** the cursor string. Cursor formatting is backend-owned; malformed hand-built cursors return `400 INVALID_SYNC_CURSOR`. A `410 CURSOR_EXPIRED` (checkpoint older than 30-day tombstone retention) triggers the full resync flow: clear cursor → staging-cache rebuild from a full pull → keep pending outbox mutations and re-push after resync (FE-18).

> [!IMPORTANT]
> **Outbox eviction is refuse-to-queue (`FR-SYN-02`)**: when the IndexedDB outbox (`sync_outbox`, max 500) is full, **new mutations are rejected at enqueue time** — mutations are blocked with a strong warning banner and a capacity indicator. There is **no FIFO silent drop** of already-queued user work; the user stays in control of what is kept.

> [!NOTE]
> **Draft store limits (FE-17)**: prompt drafts in `chrome.storage.local` expire after **30 days (TTL)**, keep at most the **50 most recently used drafts (LRU eviction)**, and surface a warning as the ~5MB local-storage quota approaches. Drafts persist across extension updates (re-injection) because `chrome.storage.local` survives the update.

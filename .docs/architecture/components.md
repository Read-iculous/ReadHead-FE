# Component Architecture — ReadHead-FE

## 1. Extension Components Breakdown

### 1.1 In-Page Content Script (`src/extension/content/`)
- **`SelectionWatcher`**: Listens for user text highlights; calculates coordinates for floating tooltip.
- **`FloatingActionMenu` (Shadow DOM)**: Renders quick-action buttons: *Explain*, *Summarize*, *Translate*, *Ask AI*.
- **`DwellTracker`**: Measures local paragraph dwell time and scroll activity. Features idle detection (pauses when inactive > 45s or tab hidden), minimum word threshold (>= 25 words), 5-minute dismissal cooldown, and offline suppression.
- **`AccessibilityRenderer`**: Modifies typography on demand. Injects local OpenDyslexic font assets via `chrome-extension://` to bypass host CSP, applies Bionic Reading exclusively to read-only text nodes while preserving host DOM and interactive elements, and supports 1-click full undo.
- **`DOMExtractor`**: Extracts clean article text and metadata using `@mozilla/readability`. Implements multi-tier fallback for gated paywalls/canvas, hooks into SPA navigation events (`popstate`, `MutationObserver`), and handles cross-origin iframe boundaries.
- **`HighlightManager` / `HighlightPopover`**: In-page highlight markers (`<mark data-highlight-id>`) with the edit popover (color/note/delete) — FE-19.

### 1.2 Side Panel (`src/extension/sidepanel/`)
- **`SidePanelApp`**: Root container responding to active tab changes.
- **`MessageList` (`sidepanel/components/`)**: Virtualized message list rendering user prompts and AI responses (FE-12).
- **`ChatMessageItem` (`sidepanel/components/`)**: Individual bubble handling markdown, timestamps, and model badges (FE-12).
- **`MarkdownViewer` (`sidepanel/components/`)**: Live incoming SSE token rendering — `react-markdown` + `remark-gfm`, KaTeX formulas, and Prism code highlighting with copy buttons (FE-12).
- **`CitationPill` (`sidepanel/components/`)**: Displays clickable citation badges (`[Source: §3.2]`) linking AI answers to specific paragraphs on the active webpage (FE-12).
- **`PromptInputBox` (`sidepanel/components/`)**: Auto-resizing composer with "Ask about page" pill and draft recovery (FE-12).
- **`QuizCard` (`sidepanel/components/`)**: Renders multiple-choice comprehension questions with explanation reveal upon selection (FE-13).
- **`SensitiveDataModal` (`src/shared/components/` — shared, not sidepanel-local)**: Warning dialog intercepting prompts containing PII/credentials before dispatching (FE-16; renders the BE `redacted_preview`).
- **`pdfExtractor` (`sidepanel/`)**: PDF text ingestion via `pdfjs-dist` inside the Side Panel (extension page with full DOM/fetch) — content scripts cannot run in Chrome's PDF viewer; triggered by the "ReadHead: extract PDF text" context menu (FE-08).

### 1.3 Popup & Options (`src/extension/popup/` & `src/extension/options/`)
- **`PopupApp` (`popup/PopupApp.tsx`)**: Displays current auth/connection status, active AI provider, today's usage badge (`GET /users/me/usage?period=day`), sync status row, Privacy Mode badge, the master toggles (Extension Active / Accessibility / Proactive Hints / Dark Mode), the unauthenticated "Sign in" action, and the *"Open Side Panel"* button (FE-15).
- **`OptionsApp` (`options/OptionsApp.tsx`)**: Full settings tabs — *API Keys (BYOK)* vault with real-time validation badges (overwrite confirmation + delete-active-key warning), *Reading Preferences* (language selectors, accessibility profile), *Privacy & Blacklist* (privacy mode, data protection, domain blacklist editor), and *Account* (change email/password, logout, delete account, bulk wipe) — FE-15.
- **`OnboardingWizard` (`src/extension/onboarding/`)**: First-run stepper (Auth → mandatory BYOK key → default provider → optional settings → Done; FE-25). Progress persists to `chrome.storage.local` on every step transition (MV3-safe); `onboarding_completed` is local-only and never synced.

---

## 2. Shared Subsystems (`src/shared/`)

### 2.1 Services & API Client (`src/shared/services/`)
- **`apiClient`**: Axios/Fetch client configured with interceptors for JWT access token injection, automatic refresh token rotation (proactive refresh at 13 min of the 15-minute TTL), `503 REFRESH_TEMPORARILY_UNAVAILABLE` retry policy (≤ 2 retries honoring `Retry-After`), and `403 EMAIL_NOT_VERIFIED` routing to the verify-pending view.
- **`sseStreamReader`**: Wraps `fetch` + `ReadableStream` to consume `POST /api/v1/ai/stream`. Emits typed events (`start`, `token`, `citation`, `error`, `done` — full 5-event protocol per `api/sse-streaming.md` §2); authenticates only at the handshake (no mid-stream token re-validation) and treats `done` usage fields as nullable.
- **`storageAdapter`**: Abstraction over `chrome.storage.local` (in extension) and `localStorage` (in web app).
- **`onboardingState`**: Persists wizard `{ step, onboarding_completed }` to `chrome.storage.local` only (never synced).

### 2.2 Global Zustand Stores (`src/shared/stores/`)
- **`useAuthStore`**: User identity, JWT tokens, login/logout, session expiry listener.
- **`useSettingsStore`**: Active AI provider, proactive assistance sensitivity, dark/light theme, accessibility flags.
- **`useTabContextStore`**: Active `tabId`, extracted article context, selected snippet, active draft text.
- **`useOnboardingStore`**: Wizard step tracking with local-only `onboarding_completed` flag (excluded from `/sync`).

### 2.3 UI Design System (`src/shared/components/ui/`)
- Accessible primitives powered by **Shadcn/ui** (Dialog, DropdownMenu, Button, Input, Switch, Tooltip, Progress, Toast, Tabs).

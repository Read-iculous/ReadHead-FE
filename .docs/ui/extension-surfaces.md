# Extension Surfaces Specification — ReadHead-FE

> Current implementation (2026-12-05): User-ID-only local access, fixed light theme; Side Panel has Đọc/Thư viện/Quiz/Tiến độ. Options has AI, reading preferences, privacy, profile/data and conditional admin. Five selection actions are implemented; Highlight opens a note confirmation in the panel, and CSS Highlights restores exact paragraph anchors. The detailed sections below remain the full target specification where broader behavior differs. See [implementation status](../development/implementation-status.md) for delivered limits, including offline/PDF/i18n/KaTeX.

## Active onboarding and power controls

Popup exposes a persistent device-local master switch even before connecting a profile. A paused panel shows a clear resume screen; disabling restores host typography, hides page controls and cancels active AI requests without replay. ConnectScreen defaults to display-name creation with a configurable shared backend; UUID recovery is a separate mode. Connection metadata persists in trusted local storage. See [sharing guide](../development/shared-backend-and-onboarding.md).

## 1. Extension Surfaces Overview

The Chrome Extension delivers functionality across 4 distinct user interfaces (plus a one-time **Onboarding Wizard** rendered on the Side Panel / Options surfaces — see §6):

```
┌────────────────────────────────────────────────────────────────────────────┐
│ 1. IN-PAGE CONTENT SCRIPT (Host Webpage)                                   │
│    - Text selection creates floating quick-action bubble (Shadow DOM)      │
│    - Injects OpenDyslexic / Bionic Reading cues into host page body        │
│    - Subtle proactive prompt chip in bottom corner when reader is stuck    │
├────────────────────────────────────────────────────────────────────────────┤
│ 2. CHROME SIDE PANEL (Primary Workspace)                                   │
│    - Embedded alongside the webpage; never overlaps or covers text         │
│    - Full AI chat conversation, SSE streaming response, KaTeX rendering    │
│    - Interactive Comprehension Quiz cards & evaluation feedback            │
├────────────────────────────────────────────────────────────────────────────┤
│ 3. ACTION POPUP (Toolbar Click)                                            │
│    - Quick glance: Connection status, active AI provider                   │
│    - Master toggles: Extension On/Off, Accessibility, Proactive Hints      │
│    - One-click button: "Open Side Panel"                                   │
├────────────────────────────────────────────────────────────────────────────┤
│ 4. OPTIONS PAGE (Dedicated Full-Tab Settings)                              │
│    - BYOK Key Vault manager (Google Gemini, OpenAI, Anthropic Claude)      │
│    - Domain blacklist manager                                              │
│    - Default reading preferences & proactive dwell threshold tuning        │
└────────────────────────────────────────────────────────────────────────────┘
```

> **Toolbar click opens the Popup (default behavior)**: clicking the extension's toolbar icon opens the **Action Popup**, *not* the Side Panel. The Side Panel opens through exactly three paths: (1) the **"Open Side Panel" button inside the Popup**, (2) the **context menu entry "Open ReadHead Side Panel"**, and (3) the **keyboard shortcut `Ctrl+Shift+Y`** (declared in the manifest `commands`).

---

## 2. In-Page Content Script & Shadow DOM Overlay

### 2.1 Floating Action Bubble (Text Selection)
- **Trigger**: User highlights text (`window.getSelection()`).
- **Placement**: Floats directly above the selected text with collision detection (clamps to window edges).
- **Actions** (exactly 5 core actions):
  - `Explain`: Sends snippet to Side Panel with task prompt "Explain this simply".
  - `Summarize`: Bullet-point summary of highlighted passage.
  - `Translate`: Translates into the user's configured `target_language` (see below).
  - `Ask AI`: Opens Side Panel with text prepended as context.
  - `Highlight`: Creates a saved highlight **in place** — calls `POST /reading/highlights` with the selection (`{ page_url, highlighted_text, color? }`, default color from the last used setting); on success a `<mark>` is applied to the selection and the **edit popover (§2.3) attaches to the new `<mark>`** immediately. Unlike the other 4 actions, `Highlight` does **not** dispatch to the Side Panel — it is handled entirely in the content script via `HighlightManager` (FE-19). Error handling: the BE contract defines **no `409` for creation** — only `422 VALIDATION_ERROR` (per-page 200 limit with `field="page_url"`, or malformed fields) → a toast (*"Highlight could not be saved."* + reason), no `<mark>` applied; offline → the request is **never queued in the outbox** (highlight creation is an explicit user action that must be confirmed by the server, `ADR-07`) and a toast states the highlight could not be created while offline; failure → no phantom `<mark>` is left on the page.
- **`simplify` is NOT exposed on the bubble**: the bubble intentionally keeps only the 5 core actions above. Text simplification is reachable **only** through the proactive hint chip ("Simplify this passage" — Feature G, see `development/tasks.md` FE-10). This is a documented product decision, not an omission.
- **`insight` secondary chip**: when `POST /ai/proactive-suggest` returns an `insight` object (only possible while `personalization_consent` is ON — the BE enforces a **2 insights/day/domain cap** and simply omits the field at the cap), the FE renders the insight text as a **secondary line/chip under the hint** with a Dismiss action. The FE only renders and dismisses — it never counts, suppresses, or persists the cap state itself (BE-owned).
- **Message schema (Bubble → Side Panel)**: bubble actions are dispatched **directly from the content script** via `chrome.runtime.sendMessage` with the originating `tabId` embedded in the payload, so the payload lands only in the panel bound to that tab:
  ```ts
  // src/shared/types/messages.ts
  interface ReadHeadActionMessage {
    type: 'READHEAD_ACTION';
    action: 'explain' | 'summarize' | 'translate' | 'chat';
    selectedText: string;
    pageUrl: string;
    tabId: number; // sender.tab.id, attached by the content script on send
  }
  // Sent from the content script via chrome.runtime.sendMessage({ type: 'READHEAD_ACTION', ... , tabId });
  // The Side Panel listens on chrome.runtime.onMessage and filters by its bound tabId —
  // only the panel instance bound to that exact tab processes the action. There is no
  // chrome.tabs.sendMessage hop: tabs.sendMessage does not reach extension pages.
  ```
- **Translation language**: the `Translate` action always uses the `target_language` stored in user settings (`GET /users/me/settings`). There is **no per-use language picker** on the bubble; users change the translation language in Options → Reading Preferences (or Web Dashboard settings). The translation response also includes a context-aware explanation of term meanings, not just the raw translated text.
- **Selection rules & edge cases**:
  - *Large selection*: selections larger than **10,000 bytes** are truncated to the limit, and the bubble shows a warning chip: *"Selection truncated to 10 KB"*.
  - *Editable fields*: selections made inside `<input>`, `<textarea>`, or `contenteditable` elements are **skipped entirely** — never fire AI actions on text the user is currently composing.
  - *Iframes*: content scripts run in **same-process iframes** with `all_frames: true` (FE-07), so the bubble also works there; cross-origin iframes are covered by the **background origin gate** (§7.3). In all cases the domain gate evaluates the **frame's own origin** (not just the top page origin) against the blacklist before showing the bubble or dispatching actions.
  - *PDF viewer*: text selection inside Chrome's built-in PDF viewer is **NOT supported** — content scripts do not run in the PDF viewer, so the bubble cannot appear there. PDF documents are supported only through the **pdfExtractor path** (`content_type: "pdf_text"`, FE-08), which — because the PDF viewer has no content script and no DOM access — **runs inside the Side Panel** (an extension page with full DOM + fetch) using **`pdfjs-dist`**: the trigger is the **`contextMenus` entry "ReadHead: extract PDF text"** (registered by FE-08, shown on `application/pdf` pages) → the Background reads the tab URL (permission `tabs`) → opens/activates the Side Panel → the panel `fetch(url)`es the PDF bytes → pdfjs parses the text locally → the clean text is sent as `content_type: "pdf_text"`. MVP supports **http(s) PDFs only**; `file://` PDFs require the user to enable "Allow access to file URLs" (optional enhancement, not an MVP blocker). **Scanned/image-only PDFs**: when pdfjs extracts fewer than ~150 characters (no text layer — scanned images), the panel shows the notice *"No extractable text found in this PDF. OCR is not supported."* and the send action is disabled — the FE never fabricates content the extractor could not read (`FR-CNT-04`, `SYS-IF-007`). Never via the selection bubble.
  - *Double-click (single word)*: a double-click that selects one word does **not** open the bubble (too disruptive while reading). Single-word bubble invocation is available only via the keyboard hotkey.
  - *Hotkey conflict policy*: if the host page has already bound the same key combo (e.g. `Alt+R`), ReadHead **yields** to the host page and does not intercept it. This is a documented limitation — the user can still use the selection bubble.
  - *SPA navigation*: when the SPA interceptor detects a URL change, any open bubble is **dismissed immediately** (its selection anchor is stale).
- **Shadow DOM Isolation**:
  ```ts
  const container = document.createElement('readhead-overlay-root');
  const shadow = container.attachShadow({ mode: 'closed' });
  // Mount React component tree inside shadow
  ```

### 2.2 In-Page Accessibility Re-Rendering (SRS BG-06)
- **OpenDyslexic Font Toggle**: Injects font-family `@font-face` and applies clean letter-spacing and word-spacing to article paragraphs without breaking layout.
- **Bionic Reading Fixation**:
  - Algorithm bolds the first 30%-50% of each word in the target paragraph.
  - Example: `**Int**elligent **Read**ing **Ass**istant`.
  - Non-destructive: Operates on cloned nodes or spans; original text nodes can be toggled back immediately.

### 2.3 Highlight Popover (Edit Flow & Rules)
The popover attached to a saved `<mark>` highlight (Feature I, FE-19) exposes the color picker, the personal note, edit and delete actions:
- **Creation trigger (bubble "Highlight" action)**: the 5th selection-bubble action (§2.1) creates a highlight via `POST /reading/highlights` with the selection; once the server confirms (`201 Created`), the `<mark>` is applied and this popover **attaches to the newly created `<mark>`** so the user can immediately pick a color / add a note. Failures (`422 VALIDATION_ERROR` — per-page limit or malformed fields; the BE defines no `409` for creation) and offline attempts show a toast and never leave a phantom `<mark>` — offline highlight creation is **not** queued in the outbox (explicit user actions must be server-confirmed; see §2.1).
- **Edit flow**: Editing the note and/or color calls `PATCH /reading/highlights/{id}` with `{ user_note?, color? }`. The FE applies the change **optimistically** (instant re-color / note update) and reconciles with the server response (`version` bumped, sync update event emitted to other devices).
- **Sync conflict (`409 SYNC_CONFLICT`)**: If the highlight was edited on another device, the standard conflict resolution modal opens (see `development/tasks.md` FE-18); the popover re-renders from the accepted version.
- **Stale anchor**: When the popover is opened but the anchor text no longer exists on the page (SPA re-render removed it, article updated), the highlight renders in a **"highlight no longer on page"** state — the `<mark>` is not re-applied; the entry remains in the highlights list with a muted style and an edit/delete-only popover.
- **Overlap merge**: Creating a highlight that overlaps an existing one splits and merges boundary `<mark>` tags gracefully; overlapping edits never malform the DOM tree (see FE-19 scenarios).
- **Per-page limit**: The page has a **200-highlight limit** (`422 VALIDATION_ERROR` on the 201st). As the user approaches the limit the popover shows a counter warning ("~N highlights left on this page"); at the limit, creation is blocked with the limit message.
- **Privacy Mode label**: While Privacy Mode is ON, the popover shows a small "Privacy Mode" tag — saved highlights are still explicit user actions (they persist), but new context (history logging) is not recorded.

### 2.4 Messenger Chat Bubble ("bubble" display mode, FE-36, Live)
- **Activation**: shown only when the device display mode is `bubble` (§7.3.2) **and** reading is available on the page (extension enabled, domain not blacklisted) — the same gate as the selection toolbar (§2.1). Renders **only in the top frame**; iframes never show a duplicate FAB.
- **Anatomy**: a floating round action button (bottom-right, closed shadow DOM, own scoped CSS — the content script has no Tailwind) that toggles a compact chat panel: header (page title + close), message list, composer (Enter sends, Shift+Enter newline) and an ephemeral-chat hint.
- **Streaming via the service worker**: content scripts cannot open SSE connections to the API origin in MV3 (page-context fetch), so the panel streams over a `RH_BUBBLE_STREAM` Port through the background worker; disconnecting the port always aborts the stream. The **Stop** button (composer turns red while streaming) sends an abort message.
- **Selection-aware**: the text selected at send time is sent as `selected_text` (page content omitted), mirroring the side panel's selection behavior; with no selection the extracted article is sent.
- **Ephemeral by design**: the bubble conversation is **never persisted server-side** — each request carries `ephemeral_history` (last 10 turns, 15 KB cap), exactly like Privacy Mode on the side panel. History lives only in the open panel's memory; closing the panel or navigating away discards it.
- **Sensitive-data pre-flight (Feature H)**: the same local `hasSensitiveText` heuristic runs before every send (default `data_protection_mode` is ON) and blocks with an explanatory message instead of a modal confirm.
- **Citations**: assistant turns render numbered *"Nguồn N"* chips; clicking a chip scrolls to and selects the cited snippet in place (shared anchor implementation with the selection toolbar, §2.1).
- **Page-change guard**: if the URL changes between context resolution and extraction, the send fails closed with *"Trang đã thay đổi. Hãy thử lại."*

---

## 3. Chrome Side Panel UI (Primary Workspace)

### 3.1 Layout Anatomy
- **Header**: Active tab domain badge, model selector (`gemini-1.5-flash`, `gpt-4o-mini`, etc.), and conversation actions:
  - **Clear conversation button** (starts a fresh conversation for the active tab) — this is the *only* header conversation action; there is **no pin** action (pinning was removed from the product spec).
  - **Open conversation from history**: opens the conversation list (history viewer, §3.3). Selecting a past conversation calls `POST /ai/conversations/{id}/bind` with the current tab's `reading_session_id` + `page_url` to rebind it before loading messages. Error handling:
    - `409 CONVERSATION_BUSY` → modal: *"This conversation is currently streaming in another tab."* (no auto-retry; see `api/sse-streaming.md` §2).
    - `400 TAB_CONTEXT_MISMATCH` → inline notice: *"This conversation belongs to a different page and cannot be reopened here."* with a **"Start new conversation"** action (binding is impossible; never force it).
    - `503 SERVICE_DEGRADED` → transient "Service temporarily unavailable" banner; the bind can be retried manually.
- **Message Feed**:
  - User messages (right-aligned).
  - AI responses (left-aligned) with provider logo, live token cursor during streaming, copy button, and thumbs up/down rating buttons (feedback widget visibility rules: §3.4).
  - Source Citation Pills (e.g. `[Source: §3.2]`) which, when clicked, scroll the host webpage to the referenced paragraph.
- **Input Area**: Auto-resizing textarea, "Ask about page" pill, send button, draft recovery banner if session previously expired.

### 3.2 Interactive Quiz View (Feature F)
- When user completes a long article, or clicks "Test my comprehension":
  - Renders a multi-choice quiz card (3-5 questions generated from page content).
  - User selects an answer: Card immediately indicates Correct/Incorrect with color feedback and displays an in-depth rationale grounded in the text.

### 3.3 Conversation History Viewer, Rebind & Bulk Wipe (Feature I)

#### 3.3.1 History Viewer (Side Panel)
- **Entry point**: "Open conversation from history" action in the Side Panel header (§3.1).
- **List**: Paginated from `GET /conversations` (`ConversationSummary`: `id`, `title`, `page_url`, `created_at`, `updated_at`, `message_count`). Soft-deleted conversations never appear (the list endpoint filters tombstones).
- **Load-more / infinite scroll**: When reopening an old conversation, messages load from `GET /conversations/{id}/messages` with `page`/`page_size` pagination; scrolling up fetches older pages (`order=asc`, TanStack Query `keepPreviousData`) — long conversations must never be fully loaded at once.
- **Mid-chat deletion (`404 CONVERSATION_NOT_FOUND`)**: If the active conversation is deleted (locally or synced from another device) while the user is chatting, the UI shows a toast *"This conversation was deleted."*, **locks the input area**, removes the thread from the history list, and returns to the welcome view. The streamed partial text stays visible (read-only) — never a dead composer.
- **Deleting a streaming conversation (`409 CONVERSATION_BUSY` on `DELETE /conversations/{id}`)**: attempting to delete a conversation that is **currently streaming** (in this or another tab) returns `409 CONVERSATION_BUSY`. The UI surfaces a **toast/modal** — *"This conversation is streaming right now. Wait for the response to finish (or stop it) before deleting."* — the conversation stays in the list, nothing is deleted, and there is **no auto-retry** (`ADR-09`); once the stream ends (or the user presses Stop), the delete action becomes available again and can be re-triggered by the user.
- **Tombstone sync**: When `/sync/pull` delivers a conversation tombstone (`is_deleted: true`), the viewer removes the row immediately and, if it is the active conversation, applies the same 404 handling above.

#### 3.3.2 Rebind Rules (`POST /ai/conversations/{id}/bind`)
- Rebinding is required whenever the Side Panel attaches to a conversation that was not opened in the current tab session — notably **when `sessionStorage` lost the binding** (panel/browser restart, crashed tab, reopened conversation from history).
- On rebind, the FE sends the current tab's `reading_session_id` + `page_url`. Success → messages load normally. Failures map per §3.1 (`409 CONVERSATION_BUSY` modal, `400 TAB_CONTEXT_MISMATCH` → offer new conversation, `503 SERVICE_DEGRADED` → retryable banner).
- Note (`FR-SYN-08`): the sync pull **never auto-attaches** a synced conversation to a tab — binding is always an explicit user action through the viewer.

#### 3.3.3 Bulk Wipe ("Delete all conversations") — REAL destructive action
- **Entry points (exactly two)**: the **Side Panel history drawer overflow menu** and **Options → Account** ("Delete all conversations"). Reading history keeps its **own separate** clear button (in the Web Dashboard Privacy Center) — the two scopes are never mixed in one dialog.
- **Confirm dialog** (single explicit confirmation, destructive styling) with the scope stated verbatim: *"This permanently deletes all conversations across all your devices. Reading history is not affected."* (Delete all / Cancel).
- **Backup disclosure** (`FR-HIS-10`): the dialog must include the line: *"Deleted data may persist in encrypted backups for a limited retention period."*
- **Result handling**: `DELETE /conversations` returns `{ deleted_count, skipped_streaming }`. If `skipped_streaming > 0`, show a follow-up notice: *"{n} conversation(s) were still streaming and were not deleted."* All deleted conversations arrive as tombstones via `/sync/pull` on other devices.

### 3.4 AI Feedback Widget — Visibility & Persistence Rules
- **Privacy Mode → widget hidden**: When `privacy_mode_enabled` is ON, messages are ephemeral (no persisted `message_id`), so `POST /ai/feedback` would always fail with `404 MESSAGE_NOT_FOUND`. The feedback widget (thumbs up/down) is **hidden entirely on every turn while Privacy Mode is active** — not merely disabled. Each turn may additionally carry a small **"Privacy Mode" badge** so users understand why rating is unavailable.
- **`PERSISTENCE_FAILED` turns**: A turn labeled **"Not saved"** has no `message_id` (BE holds no saved copy) → the feedback widget is **hidden for that turn**. The "Not saved" label itself is rendered instead (see `api/backend-contract.md` §3).
- **Submission rules**:
  - A rating-only tap (thumbs up/down without a report reason) **is still submittable** — `report_reason` and `comment` are optional.
  - Invalid enum values (`rating`, `report_reason`) surface `422 VALIDATION_ERROR`; the FE only ever sends canonical enum values from the fixed chip list (`inaccurate`, `hallucination`, `harmful`, `other`).
  - Rate limiting uses the general API bucket: on `429 RATE_LIMIT_EXCEEDED` the widget disables with a countdown for the window.

---

### 3.5 Privacy Mode Toggled Mid-Conversation
- **Current turn is never cut**: enabling Privacy Mode **while a turn is streaming** does **not** abort or truncate the in-progress stream — the current turn runs to completion and is treated as it was at its start (admission-time behavior; the conversation it belongs to persists as before).
- **Next turns apply Privacy Mode immediately**: every turn **started after** the toggle is ephemeral — not persisted, no `message_id`, feedback widget hidden (per §3.4). No reload or rebind is needed; the panel reflects the new mode reactively from `useSettingsStore`.
- **Signaling**: once the toggle lands mid-conversation, the panel shows the **"Privacy Mode" badge** on the composer (and on subsequent turns) so the user can see why rating disappears and why the conversation is no longer growing after the current turn.
- **Ephemeral multi-turn context is client-owned**: since Privacy Mode persists nothing, the panel maintains an in-memory `ephemeral_history` array of prior turns — **max 10 messages / 16 KB UTF-8, oldest trimmed first** — attached to each `/ai/stream` request (contract §2.4). It is never written to any persistent storage and never synced; closing the panel or ending the Privacy-Mode conversation discards it (FE-12 owns the implementation).

---

## 4. Login / Signup Screen (Side Panel View, route `/login`)
The Side Panel renders an embedded authentication view whenever no valid session exists. Multiple flows (auto-refresh failure, onboarding step 1, popup "Sign in" button) redirect to this view.

- **Boot loading state (no login flash)**: when the panel opens with **unknown auth state** (fresh open, browser restart), it first renders a **skeleton loading state** while the silent boot runs (hydrate the refresh token from `chrome.storage.local` → `POST /auth/refresh` → `GET /users/me`). Only when the boot completes does the panel render the login view (session unrecoverable) or the workspace (session valid). A stored-refresh-token open **never flashes the login form mid-restore** — the same rule as the web portal splash (`ui/web-dashboard.md` §6).

### 4.1 Fields & Actions
- **Email + Password form**: Email input, password input (masked, show/hide toggle), primary "Sign in" button, secondary link to "Create account" (name, email, password).
- **OAuth buttons**: "Continue with Google" and "Continue with GitHub" (see `technical/auth-flow.md` §4 for the popup handshake and cancel/deny handling).
- **Supporting links**: "Forgot password?" → opens the Web Portal `/forgot-password` page in a new tab.

### 4.2 Error States
| Condition | UI Behavior |
|---|---|
| `401 INVALID_CREDENTIALS` | Inline error under the form: *"Incorrect email or password."*; form values (except password) preserved |
| `403 EMAIL_NOT_VERIFIED` | **Do not show a generic error.** Swap the form for the **verify-pending view**: neutral "Check your inbox" copy + the submitted email + **Resend verification** button with countdown (rate limit 3/hour; `can_resend: true` in the response) |
| `429 RATE_LIMIT_EXCEEDED` (login attempts) | Inline warning: *"Too many attempts. Try again in X minutes."*; submit button disabled with countdown |
| Network offline | Inline neutral banner: *"You appear to be offline. Reconnect and try again."* |
| OAuth popup cancelled/denied | Inline neutral message: *"Sign-in was cancelled."*; buttons re-enabled (never a stuck spinner) |

### 4.3 Create Account (Side Panel "Create account" view)
The Side Panel registration form mirrors the Web Portal `/register` error semantics (`ui/web-dashboard.md` §2) for copy, states and anti-enumeration behavior:
- `409 EMAIL_ALREADY_EXISTS` → **neutral** anti-enumeration copy suggesting sign-in or forgot-password (*"An account with this email may already exist — try signing in or reset your password."*) — never reveals whether the address is registered.
- `429 RATE_LIMIT_EXCEEDED` (registration attempts) → inline warning with remaining cooldown; submit disabled with countdown.
- Network offline → inline neutral banner; submit disabled.
- **Loading/disabled submit state**: while the request is in flight the submit button (and OAuth buttons) are disabled with a spinner — no double submission; on any failure the form values are preserved and the buttons re-enable.
- Field-level `422 VALIDATION_ERROR` messages render inline on the offending field.
- Success → the **verify-pending view** (§4.2 `403 EMAIL_NOT_VERIFIED` state, reused after registration).

---

## 5. Shared Error, Empty & Loading States
All extension surfaces (Side Panel, Popup, Options) reuse a common set of states:

- **429 Stream Concurrency Modal**: When `429 STREAM_CONCURRENCY_EXCEEDED` is returned (3rd concurrent SSE stream), show a centered modal: *"You have reached the maximum of 2 simultaneous streaming requests. Please wait for one to finish."* with a single "Got it" action. The **send action stays disabled until the `Retry-After` window expires** (send disabled until Retry-After expires), then re-enables automatically — never an auto-retry.
- **Quota Banner**: `UPSTREAM_QUOTA_EXCEEDED` renders a persistent amber banner above the input area: *"Your {provider} quota is exhausted. Switch provider or update your key in Settings."* with an "Open Settings" deep link.
- **"No active key" Badge**: `NO_ACTIVE_API_KEY` (or provider without a stored key selected) renders a badge in the Side Panel header: *"No active {provider} key — Configure"*; clicking deep-links to Settings. Streaming is blocked with a toast until a key is set.
- **`UPSTREAM_KEY_INVALID` Banner**: SSE `event: error` with this code renders a red banner: *"API key invalid for {provider} → Open Settings"* (provider switch suggested per `FR-KEY-05`).
- **Skeleton Loaders**: Conversation history, quiz cards, and Settings lists render shimmer skeletons (never blank panes) while TanStack Query caches are cold.
- **Empty States**: No conversations yet → welcome view with quick-start prompt pills; no history items → illustrated "Nothing here yet" card; no API keys → guided call-to-action pointing at the onboarding BYOK step.
- **Help docs search — no results**: when the Help Center (web `/docs/*`, linked from all extension surfaces) search matches zero articles, it renders the empty state — *"No articles match your search. Try different keywords, or browse the full list in the sidebar."* — never a blank results pane (mirrors `ui/web-dashboard.md` §5).
- **Dark Mode Toggle**: Available in the extension **Settings tab (Options → Account/Appearance group)** and the **Action Popup** (quick toggle) — not a separate "Options appearance section". Implemented with the design-system dark/light tokens (`FR-CFG-01~07`); the preference persists in local settings and applies instantly to all surfaces.
- **Streaming text accessibility**: the Side Panel streaming response region is announced with **`aria-live="polite"`** so screen readers follow incoming tokens without interrupting user focus.
- **Silent-disconnect / interrupted state (Side Panel)**: a stream that ends without `done` or `error` (or stalls > 30s with zero bytes, heartbeat comments included) marks the turn with an **interrupted badge** — *"Connection lost before the response finished"* — plus an inline **Retry** button that re-streams from the beginning (new message; partial text stays intact with its badge). No auto-reconnect (`FR-ERR-04`; `api/sse-streaming.md` §6–§7).
- **"Streaming in background tab" badge (Side Panel header)**: when the user switches the active browser tab mid-stream, the panel keeps rendering the in-flight turn into the originating tab's conversation (never aborts, ADR-15) and the header shows a **"streaming in background tab"** badge until the stream completes or the user presses Stop.
- **"Extension was updated" banner (all in-page surfaces)**: when a content script detects `Extension context invalidated` (the extension was updated/reloaded while the page stayed open), the surface shows the banner *"ReadHead was updated — reload this page to continue."* — no hidden breakage; bubble/chips are suppressed until reload (FE-06).
- **Catch-all unmapped error banner**: an error code with no FE mapping (future BE codes) renders the generic **ErrorBanner** — *"Something went wrong. Please try again."* with the raw `code` in a secondary line — and reports it via FE-31 telemetry; never a blank pane, never a raw JSON dump (mirrors `ui/web-dashboard.md` §6).

---

## 6. Onboarding / First-Run Wizard (Feature B, `FR-CFG-01~07`, `SY-02`)
A full-surface guided flow shown once after installation, before regular use. **OAuth-first**: the wizard opens with authentication; BYOK key setup is a **mandatory, non-skippable** step (`FR-CFG-07` — the essential step).

### 6.1 Wizard Steps
1. **Auth** — Sign in / register (email+password or Google/GitHub OAuth). Existing sessions skip this step.
2. **BYOK Key** (REQUIRED, cannot be skipped) — Enter and validate at least one provider key (Gemini / OpenAI / Claude) via `POST /api-keys`. The "Next" button stays disabled until one key validates successfully.
3. **Default Provider** — Choose which validated provider/model is the default.
4. **Optional Settings** — Proactive assistance toggle (with sensitivity), Privacy Mode toggle, and the **Personalization Consent card** (see below). Skippable.
5. **Done** — Summary screen; sets `onboarding_completed: true` locally and opens the Side Panel.

#### 6.1.1 Personalization Consent Card (Step 4)
An opt-in card, **unchecked by default** (`personalization_consent: false` in settings until the user explicitly checks it). Purpose text shown on the card:

> *"Allow ReadHead to use your reading history and AI interactions to (a) adjust the explanation level and level of detail to your proficiency, and (b) improve proactive reading suggestions."*

- Checking the card writes `personalization_consent: true` via `PATCH /users/me/settings`.
- **Interaction with Privacy Mode (two independent flags)**: consent and Privacy Mode are **separate settings** — enabling one never flips the other. When **both are on**, the card (and later the Privacy Center) shows the note: *"Privacy Mode is on — new reading data won't be recorded"* while clarifying that previously recorded data is still used for personalization.
- The same consent card reappears in Options → Privacy & Blacklist and in the Web Privacy Center (`ui/web-dashboard.md` §3.3); revoking later triggers the "Delete personalization-related data?" prompt (which only deep-links to `DELETE /reading/history` + highlights deletion — it never deletes anything by itself).

### 6.2 Behavior Rules
- **Progress persistence**: The current step index is written to `chrome.storage.local` after **every** step transition (MV3 service workers die after ~30s — never keep wizard state in worker memory). Closing the Side Panel / Options mid-wizard resumes at the saved step.
- **`onboarding_completed` is LOCAL-ONLY**: the flag is stored in `chrome.storage.local` and is **NOT synced** to the cloud profile (it is not part of `/sync`).
- **Reinstall / second machine (existing user)**: On first run, the client calls `GET /users/me` (authenticated?) and `GET /api-keys` (keys already present?). Already-satisfied steps are auto-marked complete and the wizard jumps to the first unfinished step (e.g. a user with stored keys skips straight to step 3).
- **Validation failure keeps progress**: If key validation fails (`400 KEY_VALIDATION_FAILED`, `502 UPSTREAM_AI_ERROR` during outage), the wizard stays on the key step with an inline error; all previously completed steps and entered data remain intact.
- **Offline**: The wizard never pretends setup finished. Without connectivity, steps requiring the backend (auth, key validation) show an offline banner; the user may fill inputs but cannot advance past a backend-dependent step until online.
- **Session/token expires mid-wizard (step > 1)**: if the access/refresh session dies while the user is on a later step (token expiry, revocation from another device → terminal `401`), the wizard **keeps all progress** (step index + inputs persist in `chrome.storage.local`), surfaces the login requirement (Side Panel login view / re-auth prompt), and **resumes at the same step with inputs intact** once the user signs in again. `onboarding_completed` is never written on this path, and the wizard never restarts from step 1.
- **Auth enforced before the key step**: There is no guest mode — the wizard opens at the Auth step and cannot progress past it without signing in. Once signed in, the key step enforces its own gate: *"Next"* stays disabled until one API key validates (`FR-CFG-07`).
- **Permission denied**: If `activeTab`/host permissions are not granted (denied during install), the final step shows a warning with a "Re-grant permissions" action instead of a silent broken first-run.
- **Never mark complete on failure**: `onboarding_completed` is written **only** after the user reaches the Done screen with a validated key. Offline exits keep the wizard pending.

---

## 7. Options Page & Action Popup — Interaction Addenda

**Settings hydration gate (all settings tabs)**: the *API Keys / BYOK*, *Reading Preferences* and *Privacy & Blacklist* tabs must **wait for `GET /users/me/settings` to resolve before rendering any control value** — while the request is in flight they show skeletons (per §5), and they **never render local default values first** (a default flashing before the synced value arrives reads as a broken toggle and can trigger accidental writes). Until hydration completes, toggles/selectors render disabled on the skeleton.

### 7.1 Options Page (BYOK Vault)
- **Overwrite Confirmation**: When the user pastes a key for a provider that already has a stored key, a confirm dialog appears: *"A key for {provider} already exists. Replacing it will overwrite the stored key (last-write-wins)."* with *Replace* / *Cancel*. Cancel keeps the existing key untouched.
- **Key paste normalization**: a key pasted with trailing whitespace/newlines (common clipboard artifact) is stripped before the "Test Key" call — validation never fails on formatting.
- **Stale-key badge**: a vault row whose `last_validated_at` is older than **30 days** (or `null` — validated once at save, never re-checked) shows the *"Key unchecked > 30 days"* badge with a **Re-validate** action calling `POST /api-keys/{provider}/validate`. A mid-stream `UPSTREAM_QUOTA_EXCEEDED` from that provider links back to the badge — the user is nudged to re-validate rather than assume the key is broken.
- **Delete-Active-Key Warning**: Deleting the key whose provider is currently `default_provider` shows a warning: *"This is your active provider. Deleting it resets your default provider — AI features will be unavailable until you set another key."* Requires explicit confirmation. After deletion, the default provider badge shows "None" (matches BE `400 NO_ACTIVE_API_KEY` behavior).
- **Account tab (Options → Account)**: mirrors the Web Portal account flows (`ui/web-dashboard.md` §3.3) inside the extension — **change email** (`PATCH /users/me` with `current_password`; `401 INVALID_CREDENTIALS` inline, `409 EMAIL_ALREADY_EXISTS` inline, success → verify-pending notice **with the USR-03 grace copy** — the session continues on the old email until the new address is verified), **change password** (`PATCH /users/me/password` — `401`/`400 NO_PASSWORD_SET`/`422` per `technical/auth-flow.md` §3.4; success notice explains other devices were signed out), **delete account** (`DELETE /users/me` with confirmation + password for password accounts; success → local purge + Web Portal `/goodbye`), and the **"Delete all conversations"** entry (§3.3.3 bulk wipe).

### 7.2 Options Page — Reading Preferences Tab
In addition to explanation level, proactive dwell threshold and accessibility profile, the tab exposes **two language selectors**:
- **UI Language** (`ui_language`): `Tiếng Việt (vi)` / `English (en)` — switches the language of all ReadHead extension surfaces. Default `vi`. Independent from the translation language.
- **Translation Language** (`target_language`): single-select from the 8 supported languages — `vi`, `en`, `ja`, `zh`, `ko`, `fr`, `de`, `es` — with one marked as **active**. This is the language used by the bubble `Translate` action; there is no per-use picker. Selecting a value writes it via `PATCH /users/me/settings`; the backend rejects unsupported values with `400 UNSUPPORTED_LANGUAGE`.

### 7.3 Options Page — Privacy & Blacklist Tab
The tab contains exactly the following items (domain **blacklist only** — ReadHead has no domain whitelist):
1. **Privacy Mode toggle** (`privacy_mode_enabled`).
   - **Turning Privacy Mode OFF requires a confirm dialog**: *"Turn Privacy Mode off? New conversations and reading history will be saved from now on."* (Turn off / Cancel).
   - After toggling off, a **banner** is shown across extension surfaces: *"New conversations will be saved from now on"* (dismissable, shown for the session).
2. **Data Protection toggle** (`data_protection_mode`): controls whether the pre-flight sensitive-content modal blocks by default (Feature H).
3. **Domain Blacklist Manager**: tag input for domains (`chase.com`, `internal-wiki.corp`, wildcard patterns like `*.bank.com`) where all extension activity is suspended. No whitelist counterpart exists.
   - **Adding the currently open tab's domain takes effect immediately**: the in-page chip/surface (bubble, hint chips, highlight popovers) on that tab disappears **instantly** (the domain gate re-evaluates without waiting for navigation), and the Side Panel on that tab switches to the **domain-blocked state** — *"ReadHead is disabled on this domain (Privacy Blacklist)"* — with composer/chat UI inert until the domain is removed from the blacklist (no inline override, matching `400 DOMAIN_BLOCKED_BY_PRIVACY` semantics).
4. **Personalization Consent section**: the opt-in consent card (purpose text per §6.1.1), default unchecked. Toggling it on/off writes `personalization_consent`. Revoking consent shows the prompt *"Delete personalization-related data?"* with deep links to `DELETE /reading/history` and highlight deletion — the prompt **never deletes anything by itself**; the user confirms each deletion explicitly.
5. **Consent × Privacy Mode note**: when Privacy Mode is ON and consent is ON, the section displays: *"Privacy Mode is on — new reading data won't be recorded"* (previously recorded data is still usable for personalization).

### 7.3.1 Options — Support profile card (BE-35, Live)
- The **AI & language** section renders a *Hồ sơ hỗ trợ* card above the Privacy tab's surfaces, synced through the settings entity (all fields below are part of `GET/PATCH /users/me/settings` and `/sync`):
  - **Persona select** (`persona`): `general` (default) / `student` / `researcher` / `accessibility` / `language_learner` — the five audiences of `user-validation-plan.md` §2. Each option shows a one-line description of how the AI changes (prompt steering only; the FE never composes prompts itself). Changing the selection PATCHes immediately.
  - **Reading-time tracking toggle** (`dwell_tracking_enabled`, default ON): turns the local dwell-time measurement feeding proactive suggestions on/off. Each assist feature keeps its own switch — toggling this never changes `proactive_assistance_enabled`.
  - **Gaze tracking toggle** (`gaze_assist_enabled`, default OFF, labelled "coming soon"): preference stored now for the planned client-side ONNX gaze feature (ADR-18, GZ-001..009); no behavioral effect while the feature is unshipped.
  - A helper note reminds that **Privacy Mode and the domain blacklist are still respected** — these toggles only add user control, never weaken privacy gates.

### 7.3.2 Display modes — Side Panel ↔ Chat bubble (FE-36, Live)
- The reading workspace has **two display modes**, selectable **1 of 2, never simultaneous**:
  - **`sidepanel`** (default): the classic Chrome side panel workspace (§3).
  - **`bubble`**: a messenger-style chat bubble overlaid on the article page (§2.4).
- **Quick switch in the Action Popup**: a *"Kiểu hiển thị"* segmented control (`Side Panel` / `Bong bóng chat`) persists the choice to device-local `chrome.storage.local` (`rh_display_mode`) — **a device presentation preference, intentionally not part of the cloud settings sync**. Switching to *Side Panel* opens the panel immediately (popup click = user gesture); switching to *Bubble* shows the FAB on article pages without further action.
- **Mode change is reactive**: content scripts listen to `chrome.storage.onChanged`, so toggling the popup updates open tabs live — no reload required.
- The bubble obeys the same gates as every in-page surface: **reading availability** (extension toggle, domain blacklist → hidden), and Privacy Mode has no bearing on the mode itself (the bubble chat is ephemeral regardless — see §2.4).

### 7.4 Action Popup
- **Display-style switch (FE-36, Live)**: segmented control *"Kiểu hiển thị"* — `Side Panel` / `Bong bóng chat` — writes the device-local display mode (see §7.3.2); choosing *Side Panel* also opens the panel right away.
- **First-open loading state**: while the popup hydrates on open (auth/session state, settings, usage fetch in flight), it renders a **compact loading state** — skeleton rows where the status/badges/toggles will appear, never blank areas or stale-looking default values. The loading state is brief and bounded: as soon as the local stores resolve (synchronous Zustand hydration) the rows render, with network-sourced badges (usage, sync age) filling in when their requests settle.
- **Hydration failure state (5xx)**: if the settings hydration request fails with a server error (5xx / network), the popup renders an explicit **error state with a Retry button** — never a silently broken or default-valued popup. Retry re-runs the hydration fetch; the local toggles remain usable but show a "settings not synced" hint until hydration succeeds.
- **Master toggles (4)**: *Extension Active*, *Accessibility Mode*, **Proactive Hints**, *Dark Mode* — the same four toggles as FE-15 (`Proactive Hints` writes `proactive_assistance_enabled` and dismisses visible chips immediately per FE-10's toggle-off lifecycle).
- **Sync status row**: line driven by `useSyncStatusStore` — *"Synced Xm ago" / "N pending" / "Conflict"* (see `technical/state-management.md` §`useSyncStatusStore`). **Never-synced accounts (`lastSyncedAt: null`)** render *"Not synced yet"* instead of a fabricated "Synced …" or "NaN ago" value — this is the normal state for a fresh install that has not completed its first sync exchange.
- **Usage Badge**: A compact badge under the status row shows today's AI token usage, sourced from `GET /users/me/usage?period=day` (e.g. "▲ 1.2k tokens today"). Rendered only when the value is non-null; hidden (not zero-filled) when the provider metadata is unavailable.
- **Dark Mode Quick Toggle**: Listed among the master toggles (see §5).
- **Privacy Mode Badge**: an indicator (e.g. a small eye-off icon + "Privacy Mode" label) shows whether Privacy Mode is currently **on or off**. The badge must react to settings changes arriving via `/sync` (another device toggled the mode): the Popup re-renders the badge as soon as `useSettingsStore` receives the synced `privacy_mode_enabled` value — no extension reload required.

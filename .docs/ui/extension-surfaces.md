# Extension Surfaces Specification — ReadHead-FE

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
│    - Master toggles: Extension On/Off, Accessibility Mode On/Off           │
│    - One-click button: "Open Side Panel"                                  │
├────────────────────────────────────────────────────────────────────────────┤
│ 4. OPTIONS PAGE (Dedicated Full-Tab Settings)                              │
│    - BYOK Key Vault manager (Google Gemini, OpenAI, Anthropic Claude)      │
│    - Domain blacklist manager                                              │
│    - Default reading preferences & proactive dwell threshold tuning        │
└────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. In-Page Content Script & Shadow DOM Overlay

### 2.1 Floating Action Bubble (Text Selection)
- **Trigger**: User highlights text (`window.getSelection()`).
- **Placement**: Floats directly above the selected text with collision detection (clamps to window edges).
- **Actions** (exactly 4 core actions):
  - `Explain`: Sends snippet to Side Panel with task prompt "Explain this simply".
  - `Summarize`: Bullet-point summary of highlighted passage.
  - `Translate`: Translates into the user's configured `target_language` (see below).
  - `Ask AI`: Opens Side Panel with text prepended as context.
- **`simplify` is NOT exposed on the bubble**: the bubble intentionally keeps only the 4 core actions above. Text simplification is reachable **only** through the proactive hint chip ("Simplify this passage" — Feature G, see `development/tasks.md` FE-10). This is a documented product decision, not an omission.
- **Message schema (Bubble → Side Panel)**: bubble actions are dispatched to the Side Panel through the Background message bus using `chrome.runtime.sendMessage` with **tab targeting**, so the payload lands only in the panel bound to the originating tab:
  ```ts
  // src/shared/types/messages.ts
  interface ReadHeadActionMessage {
    type: 'READHEAD_ACTION';
    action: 'explain' | 'summarize' | 'translate' | 'chat';
    selectedText: string;
    pageUrl: string;
  }
  // Sent from the content script via chrome.runtime.sendMessage({ type: 'READHEAD_ACTION', ... });
  // The Background worker routes it with the sender tab id (chrome.tabs.sendMessage(tabId, msg))
  // so the Side Panel instance for that exact tab receives it.
  ```
- **Translation language**: the `Translate` action always uses the `target_language` stored in user settings (`GET /users/me/settings`). There is **no per-use language picker** on the bubble; users change the translation language in Options → Reading Preferences (or Web Dashboard settings). The translation response also includes a context-aware explanation of term meanings, not just the raw translated text.
- **Selection rules & edge cases**:
  - *Large selection*: selections larger than **10,000 bytes** are truncated to the limit, and the bubble shows a warning chip: *"Selection truncated to 10 KB"*.
  - *Editable fields*: selections made inside `<input>`, `<textarea>`, or `contenteditable` elements are **skipped entirely** — never fire AI actions on text the user is currently composing.
  - *Iframes*: when the content script is registered with `all_frames: true`, the bubble works inside same-origin-rendered iframes; the domain gate must evaluate the **iframe's own origin** (not just the top page origin) against the blacklist before showing the bubble or dispatching actions.
  - *PDF viewer*: selections inside Chrome's built-in PDF viewer behave like normal page selections — bubble + actions work as usual (text is plain text, not binary PDF).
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
- **Edit flow**: Editing the note and/or color calls `PATCH /reading/highlights/{id}` with `{ user_note?, color? }`. The FE applies the change **optimistically** (instant re-color / note update) and reconciles with the server response (`version` bumped, sync update event emitted to other devices).
- **Sync conflict (`409 SYNC_CONFLICT`)**: If the highlight was edited on another device, the standard conflict resolution modal opens (see `development/tasks.md` FE-18); the popover re-renders from the accepted version.
- **Stale anchor**: When the popover is opened but the anchor text no longer exists on the page (SPA re-render removed it, article updated), the highlight renders in a **"highlight no longer on page"** state — the `<mark>` is not re-applied; the entry remains in the highlights list with a muted style and an edit/delete-only popover.
- **Overlap merge**: Creating a highlight that overlaps an existing one splits and merges boundary `<mark>` tags gracefully; overlapping edits never malform the DOM tree (see FE-19 scenarios).
- **Per-page limit**: The page has a **200-highlight limit** (`422 VALIDATION_ERROR` on the 201st). As the user approaches the limit the popover shows a counter warning ("~N highlights left on this page"); at the limit, creation is blocked with the limit message.
- **Privacy Mode label**: While Privacy Mode is ON, the popover shows a small "Privacy Mode" tag — saved highlights are still explicit user actions (they persist), but new context (history logging) is not recorded.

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
- **Tombstone sync**: When `/sync/pull` delivers a conversation tombstone (`is_deleted: true`), the viewer removes the row immediately and, if it is the active conversation, applies the same 404 handling above.

#### 3.3.2 Rebind Rules (`POST /ai/conversations/{id}/bind`)
- Rebinding is required whenever the Side Panel attaches to a conversation that was not opened in the current tab session — notably **when `sessionStorage` lost the binding** (panel/browser restart, crashed tab, reopened conversation from history).
- On rebind, the FE sends the current tab's `reading_session_id` + `page_url`. Success → messages load normally. Failures map per §3.1 (`409 CONVERSATION_BUSY` modal, `400 TAB_CONTEXT_MISMATCH` → offer new conversation, `503 SERVICE_DEGRADED` → retryable banner).
- Note (`FR-SYN-08`): the sync pull **never auto-attaches** a synced conversation to a tab — binding is always an explicit user action through the viewer.

#### 3.3.3 Bulk Wipe ("Delete all conversations") — REAL destructive action
- **Entry point**: Side Panel overflow menu and/or Options → Account ("Delete all conversations"). Reading history keeps its **own separate** clear button (in the Web Dashboard Privacy Center) — the two scopes are never mixed in one dialog.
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

## 4. Login / Signup Screen (Side Panel View, route `/login`)
The Side Panel renders an embedded authentication view whenever no valid session exists. Multiple flows (auto-refresh failure, onboarding step 1, popup "Sign in" button) redirect to this view.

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

---

## 5. Shared Error, Empty & Loading States
All extension surfaces (Side Panel, Popup, Options) reuse a common set of states:

- **429 Stream Concurrency Modal**: When `429 STREAM_CONCURRENCY_EXCEEDED` is returned (3rd concurrent SSE stream), show a centered modal: *"You have reached the maximum of 2 simultaneous streaming requests. Please wait for one to finish."* with a single "Got it" action.
- **Quota Banner**: `UPSTREAM_QUOTA_EXCEEDED` renders a persistent amber banner above the input area: *"Your {provider} quota is exhausted. Switch provider or update your key in Settings."* with an "Open Settings" deep link.
- **"No active key" Badge**: `NO_ACTIVE_API_KEY` (or provider without a stored key selected) renders a badge in the Side Panel header: *"No active {provider} key — Configure"*; clicking deep-links to Settings. Streaming is blocked with a toast until a key is set.
- **`UPSTREAM_KEY_INVALID` Banner**: SSE `event: error` with this code renders a red banner: *"API key invalid for {provider} → Open Settings"* (provider switch suggested per `FR-KEY-05`).
- **Skeleton Loaders**: Conversation history, quiz cards, and Settings lists render shimmer skeletons (never blank panes) while TanStack Query caches are cold.
- **Empty States**: No conversations yet → welcome view with quick-start prompt pills; no history items → illustrated "Nothing here yet" card; no API keys → guided call-to-action pointing at the onboarding BYOK step.
- **Dark Mode Toggle**: Available in **Options** (appearance section) and the **Action Popup** (quick toggle). Implemented with the design-system dark/light tokens (`FR-CFG-01~07`); the preference persists in local settings and applies instantly to all surfaces.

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
- **Guest mode blocked at key step**: Continuing without signing in is blocked with an explanatory card: *"ReadHead needs a personal API key to power AI features. Sign in and add a key to continue."*
- **Permission denied**: If `activeTab`/host permissions are not granted (denied during install), the final step shows a warning with a "Re-grant permissions" action instead of a silent broken first-run.
- **Never mark complete on failure**: `onboarding_completed` is written **only** after the user reaches the Done screen with a validated key. Offline exits keep the wizard pending.

---

## 7. Options Page & Action Popup — Interaction Addenda

### 7.1 Options Page (BYOK Vault)
- **Overwrite Confirmation**: When the user pastes a key for a provider that already has a stored key, a confirm dialog appears: *"A key for {provider} already exists. Replacing it will overwrite the stored key (last-write-wins)."* with *Replace* / *Cancel*. Cancel keeps the existing key untouched.
- **Delete-Active-Key Warning**: Deleting the key whose provider is currently `default_provider` shows a warning: *"This is your active provider. Deleting it resets your default provider — AI features will be unavailable until you set another key."* Requires explicit confirmation. After deletion, the default provider badge shows "None" (matches BE `400 NO_ACTIVE_API_KEY` behavior).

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
4. **Personalization Consent section**: the opt-in consent card (purpose text per §6.1.1), default unchecked. Toggling it on/off writes `personalization_consent`. Revoking consent shows the prompt *"Delete personalization-related data?"* with deep links to `DELETE /reading/history` and highlight deletion — the prompt **never deletes anything by itself**; the user confirms each deletion explicitly.
5. **Consent × Privacy Mode note**: when Privacy Mode is ON and consent is ON, the section displays: *"Privacy Mode is on — new reading data won't be recorded"* (previously recorded data is still usable for personalization).

### 7.4 Action Popup
- **Usage Badge**: A compact badge under the status row shows today's AI token usage, sourced from `GET /users/me/usage?period=day` (e.g. "▲ 1.2k tokens today"). Rendered only when the value is non-null; hidden (not zero-filled) when the provider metadata is unavailable.
- **Dark Mode Quick Toggle**: Listed among the master toggles (see §5).
- **Privacy Mode Badge**: an indicator (e.g. a small eye-off icon + "Privacy Mode" label) shows whether Privacy Mode is currently **on or off**. The badge must react to settings changes arriving via `/sync` (another device toggled the mode): the Popup re-renders the badge as soon as `useSettingsStore` receives the synced `privacy_mode_enabled` value — no extension reload required.

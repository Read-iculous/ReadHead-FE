# Knowledge — Known Issues, Edge Cases & Operational Scenarios

This document catalogues all operational edge cases, real-world failure scenarios, and their explicit technical resolutions for ReadHead-FE.

---

## 1. Single Page Applications (SPAs) & Client-Side Navigation
- **Scenario**: Modern web applications (e.g. Substack, Medium, Twitter/X, GitHub Wiki) navigate between documents via the HTML5 History API (`pushState`, `replaceState`) without firing standard browser reload events (`chrome.tabs.onUpdated`).
- **Risk**: The extension retains stale article context and sends outdated page text or mismatched `page_url` to the backend.
- **Resolution**:
  - The Content Script intercepts `popstate`, `hashchange`, and uses a `MutationObserver` on `document.title` and `location.href`.
  - When a URL path change is detected, the Content Script invalidates the local article cache and re-invokes `DOMExtractor`. Chrome reports the same History-API navigation to the worker through `tabs.onUpdated` (`changeInfo.url`), which re-keys the panel; the reading session is per (tab, page) (ADR-12 amendment, 2026-12-16), so the new page resolves its own session and never continues the previous page's `conversation_id`. (The former `TAB_URL_CHANGED` message had no receiver and was removed.)

---

## 2. Dynamic Paywalls, Anti-Scraping & Obfuscated DOMs
- **Scenario**: News platforms (e.g. Bloomberg, WSJ, NYTimes) render obfuscated canvas text, inject full-screen paywall modals, or remove body text dynamically upon detecting dev tools or extensions.
- **Risk**: Automated whole-page extraction (`@mozilla/readability`) yields empty or truncated text, causing `422 UNREPRESENTATIVE_SOURCE`.
- **Resolution**:
  - `DOMExtractor` implements a tiered fallback:
    1. Primary: `@mozilla/readability` parses `<article>` or `<main>`.
    2. Fallback 1: Extract visible text nodes from high-density paragraph containers (`div`, `section`).
    3. Fallback 2: If extracted text is < 150 characters, prompt the user with an in-panel banner: *"This page is gated or protected. Please highlight specific text directly on the page to use ReadHead."* Active text selection (`window.getSelection()`) always supersedes whole-page extraction.

---

## 3. Chrome Side Panel Cross-Tab Persistence
- **Scenario**: In Google Chrome, opening the Side Panel (`chrome.sidePanel`) attaches it to the browser window. When the user switches tabs, the panel remains open, displaying the chat history of the previous tab.
- **Risk**: User asks a question about Tab B, but prompt context from Tab A is transmitted, causing context pollution or a `400 TAB_CONTEXT_MISMATCH` rejection.
- **Resolution**:
  - `SidePanelApp` subscribes to `chrome.tabs.onActivated`.
  - The instant the active tab changes, the UI transitions to a brief skeleton loader, pulls the active tab's `tabId` and `url` from `useTabContextStore`, and re-keys the chat timeline.
  - If the new tab has no existing conversation, a clean prompt interface is presented with quick-action chips (*"Summarize this article"*, *"Key Takeaways"*).

---

## 4. Dwell Time Idle Triggers, Inactivity & Dismissal Fatigue (Feature G)
- **Scenario 1 (User Idle)**: The user leaves their desk while reading a paragraph. The dwell timer continues incrementing, falsely concluding that the user is struggling with dense text and spamming proactive hints.
- **Scenario 2 (Dismissal Fatigue)**: The user dismisses a proactive hint because they prefer reading uninterrupted; the system triggers another suggestion on the next paragraph 20 seconds later.
- **Resolution**:
  - **Inactivity Guard**: `DwellTracker` listens for mouse movement, key presses, and scroll events. If zero user input is detected for > 45 seconds, or if `document.hidden = true` (tab switched or minimized), the timer is immediately paused.
  - **Minimum Content Length**: Dwell time is only measured for paragraphs (`<p>`) containing at least 25 words or 150 characters (ignoring headers, footers, nav links, and captions).
  - **Cooldown / Snooze Policy**: If a user dismisses a proactive hint chip, a 5-minute cooldown is activated across the active domain, and suggestions are suppressed for the next 3 consecutive paragraphs.
  - **Offline Silence**: Proactive hints are automatically disabled when `navigator.onLine = false`.

---

## 5. Strict Website Content Security Policy (CSP) vs OpenDyslexic Typography
- **Scenario**: Highly secure websites (e.g. banking portals, GitHub, government sites) enforce strict CSP headers (`font-src 'self'`, `style-src 'self'`) blocking third-party fonts or remote CDN stylesheets.
- **Risk**: Injected OpenDyslexic `@font-face` rules fail to load, resulting in broken typography or silent fallback to Times New Roman.
- **Resolution**:
  - The OpenDyslexic `.woff2` font files are bundled directly inside the extension package.
  - Declared in `manifest.json` under `web_accessible_resources`.
  - Font rules are injected referencing the secure local URL scheme: `chrome-extension://<EXTENSION_ID>/assets/fonts/OpenDyslexic-Regular.woff2`. This bypasses remote host CSP restrictions while maintaining style isolation.

---

## 6. Bionic Reading vs Virtual DOM Component Mutation Conflicts
- **Scenario**: Bionic Reading alters text by splitting words and wrapping the first half in `<b>` tags. If executed directly on the host DOM of a dynamic React/Vue application, it mutates nodes managed by the host framework's Virtual DOM, throwing catastrophic exceptions (e.g. `NotFoundError: Failed to execute 'removeChild' on 'Node'`).
- **Risk**: Crashing host single-page applications or corrupting hyperlinked text.
- **Resolution**:
  - `AccessibilityRenderer` strictly targets text nodes (`Node.TEXT_NODE`) within read-only content containers (`<article>`, `<p>`).
  - It explicitly skips interactive and executable elements: `<a>`, `<button>`, `<input>`, `<textarea>`, `<code>`, `<pre>`, `<script>`, `<style>`.
  - The original text content of every modified node is preserved in a `WeakMap<Node, string>`. When the user toggles Bionic Reading off, the original text nodes are restored instantly without triggering DOM rebuilds.

---

## 7. Multi-Account Browser Isolation & Cross-Account Leaks (FR-ACC-04)
- **Scenario**: User A logs out of ReadHead on a shared laptop. User B immediately logs into their account on the same Chrome profile.
- **Risk**: User B sees User A's un-sent question drafts, cached article extracts, or offline sync queue.
- **Resolution**:
  - Upon invoking `logout()`:
    1. Background Service Worker purges `chrome.storage.local` keys: all `draft_*` keys (`draft_${hash(page_url)}`), `cached_article_context`, `access_token`, `refresh_token` — **plus the IndexedDB outbox (`sync_outbox`) and its stored sync cursor** (queued mutations and the checkpoint belong to the outgoing account; see FE-17 `sessionPurgeService`).
    2. Background Worker broadcasts an internal runtime message `ACTION_PURGE_SESSION` to all open contexts (Side Panel, Options, Content Scripts).
    3. The Side Panel immediately resets Zustand stores to initial state and redirects to the `/login` view.
    4. In-flight requests are aborted via `AbortController`.

---

## 8. Network Dropout, Offline Draft Preservation & Safe Reconnect (FR-ERR-04, FR-ACC-06)
- **Scenario**: While composing a complex question or receiving an AI explanation, the internet connection drops or the laptop goes to sleep.
- **Risk**: User loses paragraphs of carefully written questions, or upon reconnection the client fires repeated duplicate requests causing double billing or LLM quota exhaustion.
- **Resolution**:
  - **Continuous Draft Autosave**: User input in the Side Panel prompt box is debounced (300ms) and saved to `chrome.storage.local` under the **unified draft-key scheme `draft_${hash(page_url)}`** — the key derives from `page_url` only, so a draft **survives `Ctrl+Shift+T` closed-tab restore** (a restored tab mints a new `reading_session_id`, which must therefore never be part of the key; it is stored inside the draft value instead). All FE surfaces (FE-17 draft service, auth-flow §6 expiry serialization) use this one scheme.
  - **On Expiry / Disconnect**: If an auth 401 occurs or connection is severed, the draft remains visible and editable.
  - **Strict Anti-Auto-Retry Policy (`FR-ERR-04`)**: When internet connectivity resumes (`window.addEventListener('online')`), the system shows a green connectivity toast: *"Internet connection restored"*. The system **NEVER** automatically re-dispatches the pending prompt. The user must explicitly review their draft and click the "Send" button.

---

## 9. Cross-Origin Iframes & Sandboxed Embeds
- **Scenario**: An article is rendered inside a cross-origin `<iframe>` (e.g. embedded Google Docs, Substack embeds, embedded PDFs in sandboxed viewers).
- **Risk**: Chrome Extension Content Scripts cannot access `iframe.contentDocument` due to the browser Same-Origin Policy.
- **Resolution**:
  - The Content Script checks `window !== window.top`. For nested iframes with cross-origin boundaries, automated full-page extraction is bypassed.
  - The UI displays a guidance tooltip: *"This reading section is in an isolated frame. Please highlight the text you want explained, or open the link directly in a separate tab."*

---

## 10. MV3 Runtime Failure Modes (added 2026-11-29)

### 10.1 `Extension context invalidated` After Reload/Update
- **Scenario**: The extension is reloaded or auto-updated while content scripts and the side panel from the old generation are still alive. Their `chrome.runtime` ports now point to a dead extension context, and every subsequent `chrome.runtime.sendMessage` / port call throws `Extension context invalidated`.
- **Risk**: Unhandled exceptions in host-page content scripts, silent UI freeze in the side panel, and confusing "nothing works" states until a full page reload.
- **Resolution**:
  - Standard pattern: wrap every `chrome.runtime` call in a try/catch (or a `safeRuntimeCall` helper). On `Extension context invalidated`, the surface shows an **"Extension was updated — reload this page" banner** instead of crashing or retrying into the void.
  - Drafts are **always safe**: composer input is continuously persisted to `chrome.storage.local` (see §8), and storage survives the context swap — the banner therefore never needs to warn about data loss.

### 10.2 Typography State Lost Across Extension Update (WeakMap Orphans)
- **Scenario**: The `WeakMap<Node, string>` holding original text for OpenDyslexic/bionic/line-spacing re-rendering (§6) lives in the content script's JS context. After an update, re-injection creates a **new JS context**: the original `WeakMap` is gone, previously injected `<b>` tags and style rules become **orphaned**, and the 1-click undo path no longer finds the originals.
- **Risk**: Orphaned bionic tags stacking with fresh injections (doubled bolding), broken undo, and drifted typography the user cannot reset.
- **Resolution**:
  - Every injected element/style is marked with **`data-rh-*` attributes** (e.g. `data-rh-bionic`, `data-rh-original`) instead of relying solely on the in-memory `WeakMap`.
  - On content-script boot, a **self-heal pass** scans the DOM for `data-rh-*` orphans and cleans them up (restore original text from the marker or strip the style) before applying fresh typography.
  - The WeakMap remains as the fast in-memory path within a single context; the markers are the durable fallback that keeps **1-click undo working across extension updates**.

### 10.3 Service Worker Killed Mid-POST of Reading History (FE-29)
- **Scenario**: MV3 terminates the background service worker at any moment, including between the user finishing an article and the `POST /reading/history` request completing.
- **Risk**: A reading record is lost silently — there is no user-visible failure, just a gap in the history.
- **Resolution**:
  - **Accepted loss for the in-flight request**: the record that was mid-POST when the SW died is not recovered (no user-visible error, no blocking retry).
  - **Boot retry queue**: on the next service-worker boot, pending records parked in a `chrome.storage.local` queue are re-POSTed before new events are processed, so losses are bounded to the single interrupted request.

### 10.4 Multi-Context Sync Race (Side Panel + Options + Web Tab)
- **Scenario**: The Side Panel, the Options page, and the Web Dashboard tab can each run the `syncClient`/outbox at the same time → **double pulls and double pushes** of the same outbox mutations.
- **Risk**: Duplicate mutations (double push → spurious `409 SYNC_CONFLICT`), wasted quota, and interleaved cursor advances.
- **Resolution (single-writer, ADR-16)**:
  - Extension contexts (Side Panel, Options, popup, SW) coordinate through the **Web Locks API**: only the lock holder (the *leader*) runs the sync flush.
  - The Web Dashboard tab uses a **BroadcastChannel** to elect a leader among web-portal contexts with the same rule: only the leader flushes the outbox; followers queue locally.

### 10.5 Mid-Stream Tab Switch (Continue, Not Abort — ADR-15)
- **Scenario**: The user starts a stream on Tab A, then switches to Tab B. The Side Panel re-keys to Tab B's conversation (§3).
- **Risk**: Naive handling aborts the Tab A stream mid-generation, losing billed tokens and the answer the user is still waiting for.
- **Resolution**:
  - The stream **keeps running** and renders tokens into **Tab A's conversation** in the background; the panel shows a **"streaming in background tab" badge**. Switching back to Tab A reveals the progressing answer.
  - **No auto-abort on re-key** (ADR-12 tears down only the UI view, not the stream): the stream reader lives in a **panel-level controller** independent from the per-tab chat view.
  - Abort happens **only when the user explicitly presses Stop** (or the source tab closes — see the *Mid-Stream Tab Switch* and *Citation Fallback* scenarios of `development/tasks.md` FE-11/FE-12 for the citation fallback *"Source no longer on page"*).

### 10.6 `/ai/check-sensitive` Unreachable → FAIL-CLOSED
- **Scenario**: The pre-flight sensitive-content check (`POST /ai/check-sensitive`) returns `500` or is unreachable (offline, backend down) right before an AI request would be sent.
- **Risk**: Fail-open would send user text to the provider without the privacy scan, leaking sensitive content the block policy (FR-SEC-06) exists to protect.
- **Resolution**:
  - **FAIL-CLOSED**: the send is **blocked** and an error state is shown (*"Privacy check is temporarily unavailable — the request was not sent. Please try again."*). The user retries; nothing is dispatched while the check cannot run.
  - The client must **never fail-open**: no code path may bypass the check on timeout, 5xx, or network error. Offline drafts stay editable; only the send action is gated.

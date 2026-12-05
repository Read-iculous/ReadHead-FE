# Project Overview — Intelligent Reading Assistant (ReadHead-FE)

## 1. Executive Summary
**ReadHead-FE** is the comprehensive frontend client ecosystem for the **Intelligent Reading Assistant**. Built according to ISO/IEC/IEEE 29148:2018 standards and verified against the 6 core specification documents (BRS, StRS, OpsCon, SyRS, RTM, and SRS Draft 0.1 — located in the **repository root `.docs/` folder**: `ReadHead/.docs/HCI*.md`; `HCI.md` = BRS, `HCI (1).md` = OpsCon, `HCI (2).md` = StRS, `HCI (3).md` = SyRS, `HCI (4).md` = RTM, `HCI (5).md` = SRS), it provides an unobtrusive, accessible, and grounded reading interface directly inside modern web workflows.

The frontend is architected as a dual-surface solution:
1. **Chrome Browser Extension (Manifest V3)**: The primary daily-driver client operating seamlessly alongside web reading materials via Chrome Side Panel, Content Script overlays (Shadow DOM), and Action Popups.
2. **Web Management Portal (Dashboard & Docs)**: A standalone web application delivering user-level configuration & synced reading analytics, enterprise/admin platform health monitoring, and a static onboarding help site.

---

## 2. Business Goals (BRS §3.1.1)
- **BG-01 — Reduce Manual Reading Effort**: Eliminate context-switching between reading tabs and translation/lookup tools.
- **BG-02 — Improve Content Comprehension**: In-context explanation of domain terminology, complex idioms, and multi-lingual translation.
- **BG-03 — Knowledge Retention**: Reinforce learning through auto-generated comprehension quizzes and key takeaway syntheses.
- **BG-04 — Reading Continuity**: Multi-device synchronization of reading state, chat history, and highlights.
- **BG-05 — Personalization**: Tailored explanation styles, custom reading pace, and Bring-Your-Own-Key (BYOK) provider routing.
- **BG-06 — Reading Accessibility**: Custom typography, OpenDyslexic font support, bionic reading fixation cues, and AI text simplification.
- **BG-07 — Control, Transparency & Trust**: Strict client-side PII inspection, transparent AI citations, and AES-256 encrypted credential handling.
- **BG-08 — Measurable Evaluation**: Instant feedback loops (helpful/unhelpful ratings) and anonymized operational telemetry.

> [!NOTE]
> **Commercial model (BYOK-only, no subscription — `BR-39`–`BR-41`)**: users supply their own AI provider API keys (BYOK) and bear the associated LLM usage costs per their provider's terms (`BR-39`). The product surfaces AI usage transparency (`GET /users/me/usage`, quota/cost awareness where the provider supplies data — `BR-40`). **No commercial model is approved**: there is no subscription, no paid tier, no billing, and no payment surface anywhere in the FE (`BR-41`) — none may be introduced without revisiting the BRS.

> [!NOTE]
> **Monitoring scope (health + telemetry, no APM)**: FE-side monitoring is limited to the platform health view and content-free aggregate telemetry (request volume, provider split, error rates incl. `error_breakdown`, latency) surfaced in the Admin Portal. **No APM tooling** (traces, per-request profiling, session replay, RUM agents) is in scope for the MVP — no third-party APM SDK may be bundled into the extension or web portal.

---

## 3. Product Scope: 12 SRS Features + Admin Management

### Core Client Features (SRS §3.2)

> **Out of scope**: TTS / read-aloud is not part of the MVP — no text-to-speech surface, hotkey, or setting is exposed anywhere in the FE.
| Feature Code | Feature Name | Frontend Scope & Responsibilities |
|---|---|---|
| **Feature A** | **Account & Session Management** | Login/Register forms, Google/GitHub OAuth2 popup handshake (with cancel/deny handling), mandatory email verification (verify-pending + resend), auto-refresh JWT cycle (15-min access tokens), draft preservation on session expiry, password reset with revoke-all sessions. |
| **Feature B** | **Onboarding & Configuration** | First-run interactive setup wizard (implemented as **FE-25** — Auth → mandatory BYOK key per `FR-CFG-07` → default provider → optional settings), default AI model selection, proactive assistance toggle, privacy mode setting (with confirm dialog + "New conversations will be saved from now on" banner on toggle-off), and the opt-in **Personalization Consent** card (default off). |
| **Feature C** | **API Key Vault (BYOK)** | Secure in-memory key input, pre-flight key validation via BE, masked status indicators (`sk-...abcd`), error isolation. |
| **Feature D** | **Content Extraction & Context** | Active tab DOM article parsing (Readability/DOMParser), text selection capture, per-tab context isolation. |
| **Feature E** | **AI Reading Assistance** | Real-time SSE token streaming, markdown/KaTeX math rendering, citations highlight (with "Source no longer on page" fallback), on-page vs external knowledge badge, and silent-disconnect/retry-from-beginning recovery. |
| **Feature F** | **Comprehension Questions** | Interactive multiple-choice quiz cards triggered after reading milestones; instant feedback and explanation reveal; quiz history via `GET /quiz` / `GET /quiz/stats` with "Not taken" (`is_submitted: false`) entries and no retry of old quizzes. |
| **Feature G** | **Proactive Reading Support** | Local-first lightweight dwell time & text density monitoring; non-intrusive floating suggestion chips (BE dedups identical requests in a 300s cache → `{ has_suggestion: false }` renders no chip). |
| **Feature H** | **Privacy & Data Protection** | Client-side pre-flight PII/credential detector with default-block modal (showing BE `redacted_preview`; strong-warning override for non-editable page content + audit-log disclaimer), domain blacklist enforcement (extension-side gate + BE `400 DOMAIN_BLOCKED_BY_PRIVACY`). |
| **Feature I** | **Conversation History & Lifecycle** | Per-tab chat history viewer with paginated load-more, **tab bind/rebind** (`POST /ai/conversations/{id}/bind` — reopen a conversation in the current tab; `409 CONVERSATION_BUSY`, `400 TAB_CONTEXT_MISMATCH` handling), granular per-conversation deletion, **real bulk wipe** (`DELETE /conversations` with scope-stated confirm + backup disclosure, `FR-HIS-10`; streaming conversations are skipped), tombstone application via sync, mid-chat `404 CONVERSATION_NOT_FOUND` handling, and local draft recovery. *Addition*: personal usage statistics view (`GET /users/me/usage`, tracked even in Privacy Mode) and quiz history (`GET /quiz` family) with "Not taken" entries. No pin action exists (removed from spec). |
| **Feature J** | **Sync & Conflict Handling** | Multi-device sync indicators, offline indicator, local fallback caching when connection drops. *Note*: BYOK api-keys are **not** synced via `/sync` (fetched separately). |
| **Feature K** | **Error Handling & Recovery** | Distinguish between key/quota errors (incl. `UPSTREAM_KEY_INVALID` banner), network offline, and AI timeouts; local draft preservation; manual retry; refresh-outage resilience (`503 REFRESH_TEMPORARILY_UNAVAILABLE`); plus SSE recovery semantics — silent-disconnect detection, retry-from-beginning, `PERSISTENCE_FAILED` ("Not saved" + copy), and `409 CONVERSATION_BUSY` modal. |
| **Feature L** | **Monitoring & Operational Support** | User feedback rating buttons (thumbs up/down with reason tag), client performance metrics. *Note*: client performance metrics (TTFT, client-side latency) are **out of scope for the MVP** — FE-31 covers error telemetry only (anonymized error-code reporting; no performance instrumentation). **FE-31 MVP destination**: error telemetry records to a **local ring buffer + console (debug builds)** — the BE ingestion endpoint is future work, out of MVP scope. |

### Extended Platform Scope: Web Management Portal (Admin & User)
- **User Dashboard**: Review cross-device reading stats, manage saved highlights, export reading notes (Markdown/JSON), manage BYOK keys.
- **Admin Management Portal**:
  - *User Management*: Paginated user list, account status toggle (Active / Suspended / Banned), role management (User / Admin).
  - *System Telemetry & Health*: Live overview of total requests, upstream AI provider distribution (OpenAI vs Gemini vs Claude), and error rates (4xx, 5xx, QuotaExceeded); the feedback page shows the feedback stream with per-page helpful/unhelpful counts (no "% satisfaction" aggregate — no BE endpoint provides one).
  - *Privacy Guarantee*: Admin has zero access to user decrypted API keys, reading text, or private conversation logs.
- **Static Documentation & Help Center**: Comprehensive user guides, keyboard shortcuts, Chrome Extension installation walkthrough, and troubleshooting handbook.

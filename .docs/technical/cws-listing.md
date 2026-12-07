# Chrome Web Store Listing & Compliance Prep — ReadHead-FE

> [!IMPORTANT]
> **Docs-only status**: ReadHead-FE has no `src/` or `manifest.json` yet — this document is a **specification** prepared ahead of implementation (FE-28). Every claim here must be re-verified against the audited `manifest.json` produced by FE-24 before submission; any permission added or removed during packaging updates this file in the same change.
>
> **History note (2026-12-07)**: this "no src/ yet" statement was **temporarily false** while the previous build existed (it shipped `dist-extension/`); it is true again only because the repository was reset for the rebuild — not because the project was never built. The prior build's manifest is on branch `backup/e84a7e7-truoc-khi-dap` and can be used as a drafting reference for FE-24/FE-28.

## 1. Listing Copy

| Field | Content |
|---|---|
| **Single purpose** | *"AI reading assistance for web pages"* — explanation, summarization, translation, accessibility re-rendering (OpenDyslexic / Bionic Reading), comprehension quizzes, and reading support for the page the user is actively reading. |
| **Short description** | Read, understand and retain faster: in-page AI explanations, summaries and translation, dyslexia-friendly typography, and comprehension quizzes — bring your own AI key. |
| **Category** | Productivity → Tools (or Accessibility, per final listing decision) |
| **Language** | English primary; Vietnamese (`vi`) and English (`en`) support copy per `BR-38` |

The single-purpose statement is deliberately narrow: every surface (chat surface — bubble or side panel mode —, selection toast/bubble, in-page accessibility modifiers, quiz cards, proactive chips) exists to assist reading the current page. Listing copy must never imply features beyond that scope (no TTS, no role management UI, no generic browsing analytics for third parties).

## 2. Permissions Justification

CWS requires a written justification for every broad permission. Draft answers:

### 2.1 Host permissions — `http://*/*` + `https://*/*`

- **Why the content script needs every page**: the extension's single purpose is reading assistance **on the page the user is currently reading**. The active reading surface is arbitrary by nature — articles, documentation, blogs, PDFs opened in Chrome's viewer. Restricting host access to a fixed list would break the product's core promise ("works wherever you read"); users cannot be asked to pre-declare every site they will ever read.
- **Notation**: the manifest declares `http://*/*` and `https://*/*` (matching FE-01's host permissions) — not the broader `<all_urls>` shorthand, which would also cover schemes the extension never touches. **`file://` PDFs are not covered**: the pdfExtractor can support local PDFs only as an **optional enhancement** requiring the user to explicitly enable *"Allow access to file URLs"* for the extension (a per-user grant, not a store permission); this is not an MVP blocker.
- **What the content script does on the page**: extracts article text (Readability, client-side), applies reversible accessibility typography (OpenDyslexic / Bionic Reading), anchors in-page highlights, and shows reading-assist UI — all user-initiated or locally computed. Nothing is collected continuously in the background.
- **What it never does**: no ad injection, no affiliate link rewriting, no cross-site tracking, no background page scraping of non-active tabs. Tab isolation (`ADR-12`) bounds all context to the active tab's reading session.

### 2.2 `web_accessible_resources`

- **Why**: only the extension-bundled **OpenDyslexic font assets** (`chrome-extension://<ID>/assets/fonts/*.woff2`) need to be web-accessible so that injected stylesheets can reference them from inside host pages while bypassing host CSP `font-src` restrictions (FE-09). No executable code is exposed; resources are limited to font files via manifest glob patterns (`assets/fonts/*`), never `**/*`.

### 2.3 Other permissions (expected set — verify against FE-24's audited manifest)

| Permission | Justification sketch |
|---|---|
| `storage` | Persist settings, drafts, offline outbox, tokens via `chrome.storage.local` / `sessionStorage` (FE-05, FE-17, FE-18) |
| `tabs` | The Background worker reads the **active tab's URL** (not content) for two user-facing features: the **domain blacklist gate** (suspend all extension activity on blacklisted domains, incl. the PDF-trigger check) and the **PDF extraction trigger** (FE-08 passes the tab URL to the Side Panel's pdfExtractor for http(s) PDFs). No browsing history is stored or transmitted |
| `activeTab` | Per-tab reading-session isolation: detect active tab switches to re-key Side Panel context (FE-11) |
| `scripting` | **Programmatic content-script injection** (FE-01/FE-06): `chrome.scripting.executeScript` injects the content scripts into already-open tabs on install/update, so users never need to manually refresh pages for ReadHead to work. Injection is limited to the extension's own bundled scripts on `http(s)` pages |
| `sidePanel` | One of the two chat presentation modes (FE Spec v2 / FE-34 — the other is the in-page bubble iframe); also the PDF extractor host surface (FE-08) |
| `contextMenus` | **PDF extraction trigger (FE-08)**: the context-menu entry **"ReadHead: extract PDF text"** on PDF pages opens the Side Panel and starts the pdfExtractor flow — the documented owner of the PDF ingestion trigger (see `ui/extension-surfaces.md` §2.1) — plus the **"Open ReadHead Side Panel"** entry (FE-06) |
| `alarms` | Draft TTL cleanup and sync retry scheduling (FE-17/FE-18) — verify necessity at packaging |

### 2.4 `optional_host_permissions` — evaluated alternative

- **Option considered**: declare no static host permission and use `optional_host_permissions: ["<all_urls>"]`, prompting the user per-site (or on first use) for on-demand grants. This is the "narrow" path CWS reviewers view favorably and aligns literally with `NFR-SEC-05` (minimum permissions).
- **Costs**: a runtime permission prompt before first use on each new site (or one broad prompt later), degraded first-run onboarding (the proactive/dwell features and accessibility defaults cannot apply until granted), and per-site grant state the FE must manage and display.
- **Recommendation**: ship the MVP with static host permissions (`http://*/*` + `https://*/*`) **plus the documented mitigations below**, and keep the `optional_host_permissions` variant fully specified as the fallback if a CWS review disputes the broad grant. Rationale: the product's value proposition is zero-friction assistance on any page; a per-site consent wall before the first AI interaction measurably harms the core flow, and the mitigations below address the reviewer-facing privacy concerns directly. Re-evaluate at the first review rejection or policy update.

## 3. Data Usage Disclosure (CWS form answers)

Draft answers for the developer program policies "Data usage disclosure" form:

| Question | Answer | Basis |
|---|---|---|
| Does the item collect or use **website content**? | **Yes** — page content the user is reading is processed to provide explanations/summaries/translation/quizzes. It is sent **only to the LLM provider configured by the user (BYOK)**, relayed through the ReadHead backend at the user's request, and inspected by the pre-flight PII gate first (Feature H). It is never sold, shared with advertisers, or used for unrelated purposes. | `ADR-001/006` (BE), Feature E/H |
| Does the item collect **activity on other websites** (reading history)? | **Yes, user-opted reading activity**: page URL/title/reading time of pages read with the extension, stored server-side for the user's own history/insights, deletable at any time (`DELETE /reading/history`). Suppressed entirely in Privacy Mode and on blacklisted domains. | Feature I, `FR-PRV-*` |
| Does the item collect **user-provided text** (prompts, comments)? | **Yes** — chat prompts and optional feedback comments; feedback comments are PII-redacted server-side before admin visibility. | Feature E/L |
| Does the item collect **personal communications**? | **No**. | — |
| Does the item collect **personally identifiable information**? | **Account email/name only** (authentication), plus encrypted API keys. API keys are stored **AES-256-GCM encrypted** server-side and are never readable by admins or exposed in logs. | `ADR-003` (BE), Feature C |
| Does the item collect **health information**? | **No.** Accessibility preferences (e.g. dyslexia font) are UI settings, not health data. | — |
| Telemetry content | Operational telemetry is **content-free**: aggregate counters (request volume, provider split, error rates, latency). No page text, prompts or response content ever enter telemetry. | `ADR-016` (BE), Feature L |
| Does the item **sell or transfer** data to third parties? | **No.** Data flows only to: (a) the user's chosen AI provider (required to perform the requested AI action), (b) the ReadHead backend for storage/sync the user explicitly uses. | BRS privacy guardrails |
| Ads / affiliate links / tracking for ads? | **No** — no ads, no affiliate link rewriting, no ad-security, no behavioral ad profiling. | — |

## 4. Privacy Policy

- **URL placeholder**: `https://readhead.app/privacy` *(TODO: fill final URL at submission; the page must be live, non-gated, and cover: what is collected, the BYOK provider-data flow, reading history scope and deletion, Privacy Mode behavior, telemetry content-free-ness, data retention and account deletion).*
- The privacy policy must be consistent with the Data Usage Disclosure answers in §3 and with the user-facing Privacy FAQ (`ui/web-dashboard.md` §5). Any contract change (e.g. new endpoint collecting data) requires updating both in the same change set.

## 5. `NFR-SEC-05` ↔ `<all_urls>` Tension & Mitigations

- **The tension**: `NFR-SEC-05` mandates the minimum-permission principle, while the product design requires content-script access to arbitrary pages. This is a deliberate, documented trade-off — not an oversight.
- **Mitigations (all required, verifiable in FE-24's security audit)**:
  1. **Closed Shadow DOM** for all injected UI (`ADR-03`) — no leakage into or from host page context.
  2. **Tab isolation** (`ADR-12`) — context never crosses tabs; every AI payload carries the active tab's `reading_session_id`/`tab_id`.
  3. **Client-side pre-flight PII gate** (Feature H) — sensitive content is blocked/confirmed before transmission by default.
  4. **Local-first processing** (`ADR-06`, `ADR-11`) — extraction, dwell heuristics, accessibility rendering and PDF parsing run on-device; nothing leaves the page without an explicit user action.
  5. **Privacy blacklist + Privacy Mode** — domain-level and session-level opt-outs, enforced client-side and mirrored by the backend.
  6. **Minimal `web_accessible_resources`** — font assets only; no code exposure.
  7. **Content script budget & CSP hygiene** (FE-24) — no remote code, no `eval()`, strict `script-src 'self'`, purged source maps.
  8. **Prepared narrowing path** — the `optional_host_permissions` variant (§2.4) is specified and can ship without redesign if required by review.
- **Review-readiness checklist (pre-submission)**:
  - [ ] `manifest.json` permissions ⊆ set justified in §2 (diff checked).
  - [ ] Single-purpose statement matches shipped surfaces.
  - [ ] Data Usage Disclosure answers match §3 and the live privacy policy.
  - [ ] Privacy policy URL resolves and is consistent with §4.
  - [ ] No remote code; assets bundled; source maps stripped.
  - [ ] Screenshots show real extension surfaces (Side Panel, tooltip, accessibility toggle).

---

## 6. Chrome Compatibility Matrix

Minimum browser requirements the extension is specified against (verify the declared `minimum_chrome_version` in FE-24's audited `manifest.json` against this table before submission):

| Requirement | Minimum | Basis / Source |
|---|---|---|
| Chrome version | **≥ 114** | The **Side Panel API** (`chrome.sidePanel`, incl. `setPanelBehavior` used by FE-06) is available since **Chrome 114** — developer.chrome.com/docs/extensions/reference/api/sidePanel ("Chrome 114+"). This is the binding floor for the product's primary UI surface. |
| Manifest version | **Manifest V3** | CWS policy default: service worker background, no remote hosted code, strict CSP (`script-src 'self'`). |
| Permissions in play | `sidePanel`, `storage`, `tabs`, `activeTab`, `scripting`, `contextMenus`, `alarms`, host `http://*/*` + `https://*/*` + `web_accessible_resources` | Per §2 above; the manifest must not declare anything outside this justified set. Host notation is `http://*/*` + `https://*/*` (not `<all_urls>`); `file://` access is only a user-granted optional enhancement, never a declared permission |

- `manifest.json` should declare `"minimum_chrome_version": "114"` so older Chrome installs are not offered a broken build (the Side Panel would not open at all below 114).
- Any future API adoption (e.g. newer `chrome.storage` / `scripting` capabilities) must re-check this floor and update this matrix in the same change set as the manifest.

---
*Source of truth for CWS submission copy; companion spec to FE-28 (listing prep) and FE-24 (packaging & security audit).*

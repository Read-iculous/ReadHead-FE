# Architecture Overview — ReadHead-FE

## 1. Architectural Style & Philosophy
ReadHead-FE is engineered around a **Modular, Dual-Target Client Architecture**:
- **Zero-Friction Coexistence**: The Chrome Extension must never pollute the global scope or CSS styles of host websites. Content scripts encapsulate all injected UI inside **Shadow DOM** boundaries.
- **Strict Per-Tab Context Isolation (FR-CNT-04)**: Reading context, selected snippets, and chat sessions are keyed to the specific browser `tabId`. Switching tabs immediately swaps the active context in the Side Panel, preventing cross-tab pollution.
- **Local-First Resilience**: Draft messages, active tab readings, and token states are cached in `chrome.storage.local`. In the event of network dropouts or backend restarts, client state remains intact.
- **Separation of Presentation, State, and Transport**:
  - Presentation: Dumb UI components driven by Shadcn/ui & Tailwind CSS.
  - Client State: Zustand stores managing synchronous UI configurations.
  - Server State: TanStack Query managing async data caching and optimistic updates.
  - Transport: Dedicated typed API service layer with SSE streaming listener.

---

## 2. Chrome Extension Architecture (Manifest V3)

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           CHROME EXTENSION RUNTIME                          │
├────────────────────────────────┬────────────────────────────────────────────┤
│ 1. Content Script Context      │ 2. Background Context                      │
│ - Injected into active webpage │ - Manifest V3 Service Worker               │
│ - Text Selection Listener      │ - Lifecycle & Alarm Management             │
│ - Dwell Time & Scroll Tracker  │ - Cross-Tab Routing Hub                    │
│ - Shadow DOM Floating Tooltip  │ - Chrome Storage Persistence               │
│ - Bionic & Font Re-renderer    │                                            │
├────────────────────────────────┴────────────────────────────────────────────┤
│ 3. Extension UI Context (Dedicated Windows / Views)                         │
│ ┌─────────────────────────┐  ┌───────────────────────┐  ┌────────────────┐ │
│ │ Side Panel (Main View)  │  │ Action Popup          │  │ Options Page   │ │
│ │ - AI Chat Conversation  │  │ - Quick Status Check  │  │ - BYOK Vault   │ │
│ │ - SSE Stream Viewer     │  │ - Usage Badge (today) │  │ - Blacklist    │ │
│ │ - Quiz Generation View  │  │ - Open Sidepanel Btn  │  │ - Preferences  │ │
│ │ - Login / Onboarding    │  │ - Dark Mode Toggle    │  │ - Dark Mode    │ │
│ └─────────────────────────┘  └───────────────────────┘  └────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────┘
```

- **Onboarding Flow (FE-25)**: The extension's First-Run Onboarding Wizard (Auth → mandatory BYOK key → default provider → optional settings → Done) is an **extension surface** — it renders on the Side Panel/Options views and gates first use; `onboarding_completed` is stored local-only.

---

## 3. Web Management Portal Architecture
The web portal operates as a single-page web app built with Vite + React:
- **Public Routes**: `/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password` (email verification & password recovery), `/docs/*` (Static Help Center & Guides).
- **User Protected Routes (`/dashboard/*`)**:
  - `/overview`: Reading statistics, comprehension scores, AI usage chart, recent active documents.
  - `/history`: Full searchable **reading history** (pages read with ReadHead across devices, `GET /reading/history`) with sync controls. Conversation history lives in the **Side Panel history drawer** (FE-27); the web portal offers conversation **export + bulk delete only** (no conversation list view).
  - `/settings`: Account details (change email with current password, verified status), **BYOK key vault** (no separate `/keys` route), reading accessibility defaults, data deletion.
- **Admin Protected Routes (`/admin/*`)**:
  - `/telemetry`: Platform metrics, AI provider breakdown, error rates.
  - `/users`: User management table (Active / Suspended / Banned) with live "Send reset link" action.
  - `/feedback`: User feedback log — helpful/unhelpful ratings and problem reports (per-page counts; no cross-page "% satisfaction" aggregate exists in the MVP).

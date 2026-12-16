/**
 * Typed cross-context message contracts (FE-06 bus; FE-07 dispatches
 * READHEAD_ACTION, FE-08 extraction, FE-15 popup panel opener).
 *
 * All traffic between Content Scripts ↔ Background ↔ Side Panel ↔ Popup
 * flows through discriminated-union messages — every `type` has exactly one
 * handler shape, and unknown types are dropped by the type guard instead of
 * throwing at runtime (TechLead lens).
 */
import type { UUID } from "./api";
import type { SyncMutation } from "./sync";

/**
 * In-page quick actions. `simplify` (FE-10 dwell chip → FE-33 toast) does
 * NOT appear on the selection bubble (extension-surfaces.md §3.1: simplify
 * only via the dwell chip); `explain`/`summarize`/`translate`/`chat` do.
 */
export type ReadHeadAction = "explain" | "summarize" | "translate" | "chat" | "simplify" | "quiz";

export interface PageContent {
  url: string;
  title: string;
  text: string;
  selection: string;
  truncated: boolean;
}

/** Minimal tab identity broadcast on every context switch. */
export interface TabContextInfo {
  tabId: number;
  url: string;
  title: string | null;
  readingSessionId?: UUID | null;
}

export type ExtensionMessage =
  // FE-07 legacy dispatch — Spec v2 §3.3 (FE-33) routes quick actions
  // IN-PAGE (toast) instead; only "chat" opens the chat surface (via
  // OPEN_SIDE_PANEL + the staged page draft). Kept for contract history.
  | {
      type: "READHEAD_ACTION";
      action: ReadHeadAction;
      selectedText: string;
      pageUrl: string;
      tabId: number;
    }
  // Content script → background: ask for the MAIN-world SPA history patch
  // (isolated worlds cannot patch the page's history; inline script injection
  // violates the MV3 extension CSP — bug #9, real-stack E2E 2026-12-10).
  | { type: "INJECT_SPA_PATCH" }
  // Content script → background: SPA navigation changed the page identity.
  | { type: "TAB_URL_CHANGED"; tabId: number; url: string; title: string | null }
  // Content script → Side Panel: extraction payload (FE-08).
  | { type: "PAGE_CONTENT_EXTRACTED"; tabId: number; content: PageContent }
  // Popup → background: the "Open Side Panel" button (FE-15).
  | { type: "OPEN_SIDE_PANEL"; tabId: number }
  // Background → Side Panel: tab tracker switched the reading context.
  | { type: "TAB_CONTEXT_SWITCHED"; context: TabContextInfo }
  // Side Panel → background → content script: request page extraction.
  | { type: "EXTRACT_PAGE_CONTENT" }
  // Side Panel → content script (FE-12): highlight + smooth-scroll the host
  // page to the paragraph a citation pill points at. `snippet` is the BE
  // citation's text_snippet — matched against the live DOM, never by index.
  | { type: "SCROLL_TO_CITATION"; sourceId: string; snippet: string }
  // Any content script → background: asks for its own tab id (content
  // scripts cannot read it directly; the reply comes from sender.tab.id).
  | { type: "GET_TAB_INFO" }
  // Content script → background (FE-13): the in-page completion prompt was
  // clicked — open the Side Panel and ask it to show the quiz card.
  | { type: "OPEN_QUIZ_PANEL"; tabId: number }
  // Background → Side Panel (FE-13): relay of OPEN_QUIZ_PANEL after the
  // panel-open attempt; the panel opens the quiz card and auto-generates.
  | { type: "QUIZ_OPEN_REQUESTED"; tabId: number }
  // FE-17 master purge: any surface → background → broadcast to ALL other
  // surfaces (Side Panel, popup, content scripts) to wipe per-user local
  // state instantly (multi-account handover, FR-ACC-04).
  | {
      type: "ACTION_PURGE_SESSION";
      reason: "logout" | "unauthorized" | "password-reset";
      /**
       * L8: the sender (the worker) already wiped the shared storage —
       * receivers reset in-memory state only. Re-running the storage purge
       * would race the worker's follow-up writes after an account switch
       * (the new account's settings cache and refresh token).
       */
      storageDone?: boolean;
    }
  // FE-37 token handoff: background (onMessageExternal) or the handoff.html
  // fallback page → every extension surface. Fired ONCE per successful
  // handoff (tokens stored + `GET /users/me` verified); the onboarding Auth
  // step listens for it to auto-advance. Carries the VERIFIED user id only —
  // never the tokens themselves.
  | { type: "AUTH_HANDOFF_COMPLETED"; user_id: string }
  // FE-29 reading history: content script → background visible-dwell delta.
  // The content script measures (never calls the network); the background
  // accumulates per tab+URL and owns the single fire-and-forget
  // `POST /reading/history`. `seconds` is an integer delta (1..120)
  // accumulated while the page was visible AND the reader active;
  // `flush: true` marks the final signal for the page (pagehide /
  // visibility→hidden / SPA URL change).
  | {
      type: "READING_DWELL_TICK";
      tabId: number;
      url: string;
      title: string | null;
      seconds: number;
      flush: boolean;
    }
  // Content script → background API proxy (extension-backend-contract.md:
  // "content script không tự gọi backend" — Chrome 85+ enforces page-origin
  // CORS on content-script fetches, so the worker executes them from its
  // CORS-exempt extension origin). Carries the fully-formed request; the
  // worker never reads credentials — X-User-ID identity is NOT a secret
  // (ADR-17) and the header is built by the caller.
  | {
      type: "API_PROXY";
      method: string;
      url: string;
      headers: Record<string, string>;
      body?: string;
    }
  // Content script → background outbox relay (F02-C8, 2026-12-15). The
  // outbox IndexedDB (`readhead_sync`) is ORIGIN-partitioned: a content
  // script (http(s) origin) and the panel/sync-leader (chrome-extension://)
  // hold SEPARATE databases — a direct enqueue from the content script is
  // invisible to the single-writer leader (ADR-16) forever. The worker
  // relays the mutation into the extension-origin outbox so the leader can
  // flush it on reconnect. Sender is validated top-frame http(s).
  | {
      type: "SYNC_ENQUEUE";
      mutation: SyncMutation;
    };

export function isExtensionMessage(value: unknown): value is ExtensionMessage {
  if (!value || typeof value !== "object" || !("type" in value)) return false;
  const type = (value as { type: unknown }).type;
  return (
    type === "READHEAD_ACTION" ||
    type === "INJECT_SPA_PATCH" ||
    type === "TAB_URL_CHANGED" ||
    type === "PAGE_CONTENT_EXTRACTED" ||
    type === "OPEN_SIDE_PANEL" ||
    type === "TAB_CONTEXT_SWITCHED" ||
    type === "EXTRACT_PAGE_CONTENT" ||
    type === "SCROLL_TO_CITATION" ||
    type === "GET_TAB_INFO" ||
    type === "OPEN_QUIZ_PANEL" ||
    type === "QUIZ_OPEN_REQUESTED" ||
    type === "ACTION_PURGE_SESSION" ||
    type === "AUTH_HANDOFF_COMPLETED" ||
    type === "READING_DWELL_TICK" ||
    type === "API_PROXY" ||
    type === "SYNC_ENQUEUE"
  );
}

/** Reply contract: handlers resolve with data or a plain-string failure. */
export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

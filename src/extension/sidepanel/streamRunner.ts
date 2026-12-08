/**
 * Panel-level stream controller (FE-12) — ADR-15.
 *
 * Stream readers live HERE (module scope), never inside the per-tab React
 * view: switching the active browser tab re-keys the view (FE-11) but the
 * controller keeps rendering tokens into the ORIGINATING tab's conversation,
 * and the header shows a "streaming in background tab" badge. The only
 * client-side abort is the explicit Stop button.
 *
 * Every terminal path is explicit:
 *   - `done`                    → finish (finish_reason length → notice)
 *   - `event: error`            → mapped per ERROR_POLICY, text kept
 *   - StreamInterruptedError    → interrupted badge + Retry (from start)
 *   - AbortError (user Stop)    → partial text settles, no badge
 *   - handshake ApiError        → mapped per ERROR_POLICY (busy → modal)
 * No auto-reconnect, no auto-retry (FR-ERR-04, api/sse-streaming.md §6-7).
 */
import type { Citation, AIStreamRequest, StreamEvent } from "@/shared/types/ai";
import type { UUID } from "@/shared/types/api";
import {
  ApiError,
  SESSION_END_CODES,
} from "@/shared/services/apiClient";
import {
  StreamConcurrencyError,
  StreamInterruptedError,
  streamAI,
} from "@/shared/services/sseStreamReader";
import { useAuthStore } from "@/shared/stores/useAuthStore";
import {
  buildEphemeralHistory,
  useChatStore,
  type ChatTurn,
} from "@/shared/stores/useChatStore";
import { sendToTab } from "@/extension/background/messageBus";
import { getMasterEnabled } from "@/shared/services/masterSwitch";
import { usePreflightStore } from "@/shared/stores/usePreflightStore";
import { useSettingsStore } from "@/shared/stores/useSettingsStore";
import { isBlacklistedUrl } from "@/shared/services/domainBlacklist";
import { preFlightScan, redactedPreviewFor } from "@/shared/services/preflight";
import type { SensitiveMatch } from "@/shared/services/sensitiveDataInspector";

// ---------------------------------------------------------------------------
// Request payload builder (pure, byte budgets per contract §2.4)
// ---------------------------------------------------------------------------

/** Contract §2.4: user_prompt ≤ 2000 chars (UTF-8 byte budgets elsewhere). */
export const MAX_USER_PROMPT_CHARS = 2000;

export interface StreamPayloadInput {
  prompt: string;
  readingSessionId: UUID;
  tabId: number;
  pageUrl: string;
  pageTitle: string | null;
  /** Extracted article text (FE-08 snapshot) — already ≤ 102,400 bytes. */
  pageContent: string | null;
  conversationId: UUID | null;
  provider: string | null;
  model: string | null;
  /** Privacy Mode — attach client-owned ephemeral history. */
  ephemeralHistory: Array<{ role: "user" | "assistant"; content: string }>;
  /** FE-16: one-request sensitive-content override (explicit user consent). */
  bypassProtection?: boolean;
}

export function buildStreamPayload(input: StreamPayloadInput): AIStreamRequest {
  return {
    task: "chat",
    page_url: input.pageUrl.slice(0, 8192),
    reading_session_id: input.readingSessionId,
    tab_id: input.tabId,
    conversation_id: input.conversationId,
    page_title: input.pageTitle?.slice(0, 500) ?? null,
    page_content: input.pageContent ?? undefined,
    user_prompt: input.prompt.slice(0, MAX_USER_PROMPT_CHARS),
    provider: (input.provider as AIStreamRequest["provider"]) ?? null,
    model: input.model,
    ephemeral_history:
      input.ephemeralHistory.length > 0 ? input.ephemeralHistory : undefined,
    bypass_protection: input.bypassProtection === true ? true : undefined,
  };
}

// ---------------------------------------------------------------------------
// Error policy (FE-12 banner matrix)
// ---------------------------------------------------------------------------

export type ErrorPolicyKind =
  | "key-invalid" // red banner + provider switch hint
  | "quota" // amber banner + settings link
  | "no-key" // header badge + settings link
  | "upstream" // error state + manual Retry
  | "not-saved" // PERSISTENCE_FAILED — copy rescue + Retry
  | "busy" // 409 CONVERSATION_BUSY modal
  | "session-purge" // USER_SUSPENDED / UNAUTHORIZED
  | "catch-all"; // unmapped → generic ErrorBanner + raw code

export const ERROR_POLICY: Record<string, ErrorPolicyKind> = {
  UPSTREAM_KEY_INVALID: "key-invalid",
  UPSTREAM_QUOTA_EXCEEDED: "quota",
  NO_ACTIVE_API_KEY: "no-key",
  UPSTREAM_AI_ERROR: "upstream",
  UPSTREAM_AI_TIMEOUT: "upstream",
  PERSISTENCE_FAILED: "not-saved",
  CONVERSATION_BUSY: "busy",
  USER_SUSPENDED: "session-purge",
  UNAUTHORIZED: "session-purge",
};

export function errorPolicyFor(code: string): ErrorPolicyKind {
  return ERROR_POLICY[code] ?? "catch-all";
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

const aborters = new Map<string, AbortController>();

export function isStreamRunning(sessionId: string): boolean {
  return aborters.has(sessionId);
}

/** Explicit Stop (the ONLY client-side abort — ADR-15). */
export function stopStream(sessionId: string): void {
  aborters.get(sessionId)?.abort();
}

/**
 * FE-15/FE-41 master switch OFF: abort EVERY running stream at once.
 * The abort is terminal — partial text stays in the conversation and is
 * NEVER replayed automatically (FR-ERR-04); the user re-prompts manually
 * after re-enabling the extension.
 */
export function stopAllStreams(): void {
  for (const sessionId of aborters.keys()) stopStream(sessionId);
}

export interface RunTurnParams {
  sessionId: string;
  tabId: number;
  prompt: string;
  pageUrl: string;
  pageTitle: string | null;
  pageContent: string | null;
  provider: string | null;
  model: string | null;
  /** Privacy Mode (settings.privacy_mode_enabled). */
  privacyMode: boolean;
  /** FE-16: one-request sensitive-content override (explicit user consent). */
  bypassProtection?: boolean;
}

/**
 * Runs one user turn end-to-end: appends the user + assistant turns, opens
 * the SSE stream and routes every event into the chat store.
 */
/**
 * FE-16 pre-flight gate for one outbound request. Runs BEFORE any turn row
 * is appended or any network request fires. Returns "pass" only when every
 * layer cleared:
 *   1. Domain blacklist pre-check (BE also enforces — defense in depth).
 *   2. Local inspector + `/ai/check-sensitive` (fail-closed, §preflight).
 * Every block is recorded in `usePreflightStore` (drives the modal/notice);
 * the caller simply stops — nothing was sent, nothing was appended.
 */
async function gateOutboundRequest(
  params: RunTurnParams,
  priorTurns: ChatTurn[],
): Promise<"pass" | "blocked"> {
  const preflight = usePreflightStore.getState();

  // 1. Domain privacy gate (never bypassable — contract L238: "domain
  // blacklist không bypass được"). Runs on EVERY request, override included.
  const settings = useSettingsStore.getState().settings;
  if (isBlacklistedUrl(params.pageUrl, settings?.blacklisted_domains ?? [])) {
    preflight.setBlock({
      kind: "domain",
      detail: "ReadHead đang tắt trên miền này (Privacy Blacklist).",
    });
    return "blocked";
  }

  // 2. Sensitive-content scan — prompt (editable), page content, Privacy
  // history (contract §7: scan ALL outbound text, remainder never skipped).
  // An explicit user override (bypass_protection: true) skips the rescan —
  // consent was already given FOR THIS REQUEST.
  if (!params.bypassProtection) {
    const historyParts = params.privacyMode
      ? priorTurns.slice(-10).map((turn) => ({
          label: "history" as const,
          content: turn.text,
          editable: false,
        }))
      : [];
    const outcome = await preFlightScan([
      { label: "prompt", content: params.prompt, editable: true },
      ...historyParts,
      { label: "page", content: params.pageContent, editable: false },
    ]);
    if (outcome.kind === "pass") return "pass";

    if (outcome.kind === "unavailable") {
      preflight.setBlock({ kind: "unavailable", detail: outcome.detail });
      return "blocked";
    }

    // Sensitive hit — the composer Edit range targets the FIRST prompt hit.
    const firstPromptHit = outcome.matches[0];
    preflight.setBlock({
      kind: "sensitive",
      source: "chat",
      redactedPreview: outcome.kind === "be-blocked" ? outcome.redactedPreview : null,
      matches: outcome.matches,
      editable: outcome.hasEditableMatch,
      editRange:
        firstPromptHit && outcome.hasEditableMatch
          ? { start: firstPromptHit.index, end: firstPromptHit.index + firstPromptHit.length }
          : null,
      // Override re-dispatches THIS request with bypass_protection: true —
      // only ever invoked by an explicit user click (never auto-send).
      retry: () => {
        void runTurn({ ...params, bypassProtection: true });
      },
    });
    return "blocked";
  }

  return "pass";
}

export async function runTurn(params: RunTurnParams): Promise<void> {
  // FE-41 master switch: no NEW AI turns while the extension is off —
  // covers every entry point (composer submit, Retry, quick pills).
  if (!(await getMasterEnabled())) return;
  const chat = useChatStore.getState();
  // Snapshot PRIOR turns for Privacy-Mode ephemeral history BEFORE this
  // turn's user+assistant rows are appended.
  const priorTurns = chat.getConversation(params.sessionId).turns;

  // ---- FE-16 pre-flight (BEFORE any turn row or network request) --------
  const gate = await gateOutboundRequest(params, priorTurns);
  if (gate !== "pass") return; // block recorded in usePreflightStore
  // -----------------------------------------------------------------------

  // User turn FIRST (chronological feed), then the streaming assistant row.
  chat.addUserTurn(params.sessionId, params.prompt, params.privacyMode);
  const assistant = chat.addAssistantTurn(params.sessionId, params.privacyMode);

  // Privacy Mode: client-owned multi-turn context (contract §2.4).
  const ephemeralHistory = params.privacyMode
    ? buildEphemeralHistory(priorTurns)
    : [];

  const payload = buildStreamPayload({
    prompt: params.prompt,
    readingSessionId: params.sessionId,
    tabId: params.tabId,
    pageUrl: params.pageUrl,
    pageTitle: params.pageTitle,
    pageContent: params.pageContent,
    conversationId: chat.getConversation(params.sessionId).conversationId,
    provider: params.provider,
    model: params.model,
    ephemeralHistory,
    bypassProtection: params.bypassProtection,
  });

  const controller = new AbortController();
  aborters.set(params.sessionId, controller);
  useChatStore.getState().markStreamRunning(params.sessionId, true);

  try {
    await streamAI(payload, controller.signal, (event: StreamEvent) => {
      handleStreamEvent(params.sessionId, assistant.id, event);
    });
  } catch (error) {
    handleStreamFailure(params.sessionId, assistant.id, params, error);
  } finally {
    aborters.delete(params.sessionId);
    useChatStore.getState().markStreamRunning(params.sessionId, false);
  }
}

function handleStreamEvent(sessionId: string, turnId: string, event: StreamEvent): void {
  const chat = useChatStore.getState();
  switch (event.type) {
    case "start":
      // Conversation id persists for the session → subsequent turns continue.
      chat.setBusyModal(null);
      useChatStore.setState((state) => ({
        conversations: {
          ...state.conversations,
          [sessionId]: {
            ...(state.conversations[sessionId] ?? { turns: [] }),
            conversationId: event.data.conversation_id,
            turns: state.conversations[sessionId]?.turns ?? [],
          },
        },
      }));
      break;
    case "token":
      chat.appendTokens(sessionId, turnId, event.data.content);
      break;
    case "citation":
      chat.addCitation(sessionId, turnId, event.data as Citation);
      break;
    case "done":
      chat.finishTurn(sessionId, turnId, event.data);
      break;
    case "error":
      handleStreamError(sessionId, turnId, event.data);
      break;
  }
}

function handleStreamError(sessionId: string, turnId: string, error: { code: string; detail: string }): void {
  const chat = useChatStore.getState();
  chat.failTurn(sessionId, turnId, error);
  if (error.code === "SENSITIVE_DATA_DETECTED") {
    // BE caught what the client scan missed → open the block modal with the
    // BE redacted preview (contract L192). The turn itself shows its banner;
    // resending stays MANUAL (never auto-submit).
    const lastUserPrompt =
      [...chat.getConversation(sessionId).turns]
        .reverse()
        .find((turn) => turn.role === "user")?.text ?? "";
    void surfaceSensitiveBlock("chat", lastUserPrompt);
  }
  if (error.code === "DOMAIN_BLOCKED_BY_PRIVACY") {
    usePreflightStore.getState().setBlock({
      kind: "domain",
      detail: "ReadHead đang tắt trên miền này (Privacy Blacklist).",
    });
  }
  if (errorPolicyFor(error.code) === "busy") {
    chat.setBusyModal({ sessionId, detail: error.detail });
  }
  if (errorPolicyFor(error.code) === "session-purge") {
    // Session revoked mid-stream → the standard purge → sign-in path.
    void useAuthStore.getState().logout();
  }
}

/**
 * Fetch the BE redacted preview for an already-blocked request and open the
 * sensitive block modal (best-effort preview; the block stands regardless).
 */
async function surfaceSensitiveBlock(
  source: "chat" | "quiz",
  joined: string,
  localMatches: SensitiveMatch[] = [],
): Promise<void> {
  const redactedPreview = await redactedPreviewFor(joined);
  usePreflightStore.getState().setBlock({
    kind: "sensitive",
    source,
    redactedPreview,
    matches: localMatches,
    editable: false,
    editRange: null,
    retry: () => undefined,
  });
}

function handleStreamFailure(
  sessionId: string,
  turnId: string,
  params: RunTurnParams,
  error: unknown,
): void {
  const chat = useChatStore.getState();
  if (error instanceof StreamInterruptedError) {
    chat.markInterrupted(sessionId, turnId); // partial text kept + Retry
    return;
  }
  if (error instanceof DOMException && error.name === "AbortError") {
    chat.settleTurn(sessionId, turnId); // explicit Stop — partial kept, quiet
    return;
  }
  if (error instanceof StreamConcurrencyError) {
    chat.failTurn(sessionId, turnId, {
      code: "STREAM_CONCURRENCY",
      detail: "Đã đạt giới hạn stream đồng thời. Dừng một stream khác rồi thử lại.",
    });
    return;
  }
  if (error instanceof ApiError) {
    handleStreamError(
      sessionId,
      turnId,
      error.body ?? { code: `HTTP_${error.status}`, detail: error.message },
    );
    if (SESSION_END_CODES.has(error.body?.code ?? "")) {
      void useAuthStore.getState().logout();
    }
    return;
  }
  // Unknown failure — same catch-all discipline, never a blank feed.
  console.warn("[ReadHead] stream failure (unmapped)", params.sessionId, error);
  chat.failTurn(sessionId, turnId, {
    code: "STREAM_CLIENT_ERROR",
    detail: error instanceof Error ? error.message : "Lỗi không xác định",
  });
}

// ---------------------------------------------------------------------------
// Citation pills (FE-12) — click → content script highlight + scroll
// ---------------------------------------------------------------------------

export interface CitationResolvedState {
  found: boolean;
}

/**
 * Asks the host page to find the cited paragraph. A miss (or a dead tab —
 * sendToTab throws) resolves `{ found: false }` → the pill renders its
 * disabled "Source no longer on page" state permanently.
 */
export async function resolveCitation(
  tabId: number,
  sourceId: string,
  snippet: string,
): Promise<CitationResolvedState> {
  try {
    const result = await sendToTab<CitationResolvedState | undefined>(tabId, {
      type: "SCROLL_TO_CITATION",
      sourceId,
      snippet,
    });
    return { found: result?.found === true };
  } catch {
    return { found: false }; // tab closed / no content script / SPA nav
  }
}

/** Retry re-streams from the START — a NEW assistant turn, old kept (§7). */
export async function retryTurn(params: RunTurnParams): Promise<void> {
  await runTurn(params); // identical request; new message id from BE start
}

/** Copy rescue for PERSISTENCE_FAILED ("Not saved" — BE holds no copy). */
export async function copyTurnText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export type { ChatTurn };

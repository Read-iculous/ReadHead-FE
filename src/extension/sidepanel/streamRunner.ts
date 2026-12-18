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
import {
  buildStreamPayload,
  errorPolicyFor,
} from "@/shared/services/aiStreamPolicy";
import type { Citation, StreamErrorData, StreamEvent } from "@/shared/types/ai";
import {
  ApiError,
  SESSION_END_CODES,
} from "@/shared/services/apiClient";
import {
  StreamConcurrencyError,
  StreamInterruptedError,
  streamAI,
} from "@/shared/services/sseStreamReader";
import { currentIdentity } from "@/shared/services/identity";
import { rememberConversationForUrl } from "@/shared/services/conversationUrlIndex";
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
// Request payload builder + error policy — SHARED with the FE-33 in-page
// quick-action runner (content script). The implementations live in
// `shared/services/aiStreamPolicy.ts`; these re-exports keep the panel's
// public API (ChatMessageItem, PromptInputBox, tests) stable.
// ---------------------------------------------------------------------------

export {
  MAX_USER_PROMPT_CHARS,
  buildStreamPayload,
  errorPolicyFor,
  ERROR_POLICY,
  type ErrorPolicyKind,
  type StreamPayloadInput,
} from "@/shared/services/aiStreamPolicy";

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
  /**
   * Tab-mismatch UX (owner report 14/12): the active thread belongs to a
   * DIFFERENT page (BE 400 TAB_CONTEXT_MISMATCH). The runner detaches the
   * conversation + rewrites the banner to an actionable Vietnamese message;
   * the panel adds the header cleanup + toast.
   */
  onTabMismatch?: (conversationId: string | null) => void;
  /**
   * G1: fired once, on the stream's `start` event — the turn is accepted
   * and the composer may clear the sent text NOW instead of after the whole
   * answer (the returned promise only resolves when the stream ends).
   */
  onStarted?: () => void;
  /**
   * L9: Retry of an answer whose question is ALREADY in the feed — the id
   * of that user turn. When it is the last user turn, no duplicate question
   * bubble is added; Privacy-Mode history stops before it either way.
   */
  retryOfUserTurnId?: string;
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

export async function runTurn(params: RunTurnParams): Promise<boolean> {
  // FE-41 master switch: no NEW AI turns while the extension is off —
  // covers every entry point (composer submit, Retry, quick pills).
  if (!(await getMasterEnabled())) return false;
  // G1: one stream per session — a second Enter/Retry while the answer is
  // still streaming would only earn 409 CONVERSATION_BUSY (and a stray row).
  if (aborters.has(params.sessionId)) return false;
  const chat = useChatStore.getState();
  // Snapshot PRIOR turns for Privacy-Mode ephemeral history BEFORE this
  // turn's user+assistant rows are appended. A Retry (L9) stops before the
  // retried question: it is re-sent as the prompt, never as history too.
  const allTurns = chat.getConversation(params.sessionId).turns;
  const retryIndex = params.retryOfUserTurnId
    ? allTurns.findIndex((turn) => turn.id === params.retryOfUserTurnId)
    : -1;
  const priorTurns = retryIndex >= 0 ? allTurns.slice(0, retryIndex) : allTurns;

  // ---- FE-16 pre-flight (BEFORE any turn row or network request) --------
  const gate = await gateOutboundRequest(params, priorTurns);
  if (gate !== "pass") return false; // block recorded in usePreflightStore
  // -----------------------------------------------------------------------

  // User turn FIRST (chronological feed), then the streaming assistant row.
  // L9: retrying the LATEST question reuses its bubble (no duplicate); an
  // older one is repeated so the new answer still sits under its question.
  const lastUserTurn = [...allTurns].reverse().find((turn) => turn.role === "user");
  const reuseQuestion = retryIndex >= 0 && lastUserTurn?.id === params.retryOfUserTurnId;
  if (!reuseQuestion) chat.addUserTurn(params.sessionId, params.prompt, params.privacyMode);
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

  // F04-C7 (validation 14/12): the caller consumes the composer draft only
  // when the turn REALLY starts streaming — a blocked handshake (422
  // validation, concurrency, auth) keeps the draft so the user edits and
  // re-sends instead of retyping from scratch.
  let started = false;
  try {
    await streamAI(payload, controller.signal, (event: StreamEvent) => {
      if (event.type === "start" && !started) {
        started = true;
        params.onStarted?.();
      }
      handleStreamEvent(params.sessionId, assistant.id, event, params);
    });
  } catch (error) {
    handleStreamFailure(params.sessionId, assistant.id, params, error);
  } finally {
    aborters.delete(params.sessionId);
    useChatStore.getState().markStreamRunning(params.sessionId, false);
  }
  return started;
}

/** FE-35: resolve the profile id and remember the URL→conversation mapping. */
async function rememberConversationForUrlFromIdentity(
  pageUrl: string,
  conversationId: string,
): Promise<void> {
  try {
    const identity = await currentIdentity();
    if (!identity) return;
    await rememberConversationForUrl(identity.userId, pageUrl, conversationId);
  } catch {
    // Index writes are best-effort — never break the stream.
  }
}

function handleStreamEvent(
  sessionId: string,
  turnId: string,
  event: StreamEvent,
  params: RunTurnParams,
): void {
  const chat = useChatStore.getState();
  switch (event.type) {
    case "start":
      // Conversation id persists for the session → subsequent turns continue.
      chat.setBusyModal(null);
      if (!params.privacyMode) {
        // F11-C5 (validation 07): only PUBLIC turns adopt the conversation id.
        // Private turns get a server-side ephemeral cid that is never persisted
        // — storing it made the next post-Privacy turn reference a
        // non-existent conversation → 404 CONVERSATION_NOT_FOUND. Private
        // multi-turn context rides entirely on ephemeral_history instead.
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
        // FE-35: remember the URL→conversation mapping for session-per-URL
        // resumption (Privacy Mode leaves no resumable trail). Fire-and-forget.
        void rememberConversationForUrlFromIdentity(params.pageUrl, event.data.conversation_id);
      }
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
      handleStreamError(sessionId, turnId, event.data, params);
      break;
  }
}

function handleStreamError(
  sessionId: string,
  turnId: string,
  error: StreamErrorData,
  params: RunTurnParams,
): void {
  const chat = useChatStore.getState();
  if (errorPolicyFor(error.code) === "tab-mismatch") {
    // Owner report 14/12: the raw BE banner ("Page URL does not match the
    // conversation") gives no actionable guidance. The thread belongs to
    // ANOTHER page — rewrite the banner in plain Vietnamese and detach the
    // conversation so the NEXT send starts a fresh one on THIS page. The
    // failed turn (with the reader's prompt) stays visible for context.
    const mismatchedConversationId = chat.getConversation(sessionId).conversationId;
    chat.failTurn(sessionId, turnId, {
      code: error.code,
      detail: "Hội thoại này thuộc về một trang khác — hãy bắt đầu hội thoại mới trên trang này.",
    });
    chat.detachConversation(sessionId);
    params.onTabMismatch?.(mismatchedConversationId);
    return;
  }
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
      {
        ...(error.body ?? { code: `HTTP_${error.status}`, detail: error.message }),
        // 429: the handshake's Retry-After header drives the turn's countdown.
        ...(error.retryAfter !== undefined ? { retry_after: error.retryAfter } : {}),
      },
      params,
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
/**
 * L9: Retry the answer to ONE specific question — the user turn right before
 * the failed answer, not simply the latest question in the conversation.
 * Same request again (BE creates a new message; the failed one stays).
 */
export async function retryTurn(
  params: Omit<RunTurnParams, "prompt" | "retryOfUserTurnId">,
  userTurn: Pick<ChatTurn, "id" | "text">,
): Promise<boolean> {
  return runTurn({ ...params, prompt: userTurn.text, retryOfUserTurnId: userTurn.id });
}

/**
 * L9: the question an assistant turn answers — the closest user turn BEFORE
 * it. Null when the answer came from an in-page quick action (the panel
 * cannot replay that task: it carried task + selected_text, not a prompt).
 */
export function questionForAnswer(
  turns: ChatTurn[],
  assistantTurnId: string,
): ChatTurn | null {
  const index = turns.findIndex((turn) => turn.id === assistantTurnId);
  for (let i = index - 1; i >= 0; i -= 1) {
    if (turns[i].role !== "user") continue;
    return turns[i].origin === "quick-action" ? null : turns[i];
  }
  return null;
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

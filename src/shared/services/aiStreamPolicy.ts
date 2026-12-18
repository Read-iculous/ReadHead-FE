/**
 * Shared AI-stream request building + error policy (FE-12, FE-33).
 *
 * Extracted from the panel-level stream controller so the FE-33 in-page
 * quick-action runner (content script) builds byte-identical
 * `POST /ai/stream` payloads without a layering violation (content →
 * sidepanel imports are forbidden; shared → everyone is fine).
 *
 * Byte budgets per contract §2.4; task defaults to "chat" (panel turns);
 * quick actions pass their own AITask (explain/summarize/translate/simplify).
 */
import type { AITask, AIStreamRequest } from "@/shared/types/ai";
import type { UUID } from "@/shared/types/api";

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
  /** FE-33: quick actions send their own task; panel turns stay "chat". */
  task?: AITask;
  /** FE-33: translate target language (settings.target_language). */
  targetLanguage?: AIStreamRequest["target_language"];
  /** FE-33: quick actions carry the selection here (contract cap 10,000). */
  selectedText?: string | null;
}

export function buildStreamPayload(input: StreamPayloadInput): AIStreamRequest {
  return {
    task: input.task ?? "chat",
    page_url: input.pageUrl.slice(0, 8192),
    reading_session_id: input.readingSessionId,
    tab_id: input.tabId,
    conversation_id: input.conversationId,
    page_title: input.pageTitle?.slice(0, 500) ?? null,
    page_content: input.pageContent ?? undefined,
    user_prompt: input.prompt.slice(0, MAX_USER_PROMPT_CHARS),
    target_language: input.targetLanguage ?? undefined,
    selected_text: input.selectedText ? input.selectedText.slice(0, 10_000) : undefined,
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
  | "tab-mismatch" // TAB_CONTEXT_MISMATCH — thread belongs to another page
  | "rate-limit" // 429 RATE_LIMIT_EXCEEDED — countdown (Retry-After), then manual Retry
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
  TAB_CONTEXT_MISMATCH: "tab-mismatch",
  RATE_LIMIT_EXCEEDED: "rate-limit",
};

export function errorPolicyFor(code: string): ErrorPolicyKind {
  return ERROR_POLICY[code] ?? "catch-all";
}

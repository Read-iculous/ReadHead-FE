/**
 * AI stream contracts (FE-04), synced to BE-35 —
 * extension-backend-contract.md §6 + api/sse-streaming.md §2.
 */
import type { Provider, TargetLanguage, UUID } from "./api";

export type AITask = "explain" | "summarize" | "translate" | "simplify" | "chat";
export type ContentType = "html_article" | "pdf_text";

/** `POST /ai/stream` request body. Byte limits: selected ≤10000, page_content
 * ≤102400, user_prompt ≤2000, page_title ≤500, page_url ≤8192 (UTF-8 bytes
 * for text fields). At least one of selected_text/page_content/user_prompt
 * must be non-blank. Unknown fields are rejected by the backend. */
export interface AIStreamRequest {
  task: AITask;
  /** Required, ≤8192 chars, http/https/file. The BE never fetches the URL. */
  page_url: string;
  /** Extension-owned UUID; always send even though the schema allows omission. */
  reading_session_id?: UUID | null;
  tab_id?: number | null;
  /** Omit to open a new conversation; send the id received from `start` to continue. */
  conversation_id?: UUID | null;
  page_title?: string | null;
  selected_text?: string;
  page_content?: string;
  content_type?: ContentType;
  user_prompt?: string;
  target_language?: TargetLanguage | null;
  provider?: Provider | null;
  /** 1..100 chars when present; no whitelist (BE-34) — unknown model → 502 UPSTREAM_AI_ERROR. */
  model?: string | null;
  /** One-request sensitive-content override; never bypasses the domain blacklist. */
  bypass_protection?: boolean;
  /** Privacy-mode in-memory history: ≤10 turns, ≤16384 bytes serialized. */
  ephemeral_history?: Array<{ role: "user" | "assistant"; content: string }>;
}

// ---------------------------------------------------------------------------
// SSE event payloads (api/sse-streaming.md §2)
// ---------------------------------------------------------------------------

export interface StreamStartMeta {
  conversation_id: UUID;
  /** Assistant message id — present even in Privacy Mode (no DB record). */
  message_id: UUID;
}

export interface StreamTokenData {
  /** Append verbatim; a chunk is NOT a model token/word. */
  content: string;
  index: number;
}

export interface Citation {
  /** Backend source id (`p-N`), never a DOM selector or DOM paragraph index. */
  source_id: string;
  text_snippet: string;
  is_grounded: boolean;
  /** Currently always null — render pills without a percentage, never "0%". */
  confidence: number | null;
}

export interface StreamDoneMeta {
  message_id: UUID;
  finish_reason: "stop" | "length";
  provider: Provider;
  model: string;
  /** Nullable — render token counters only for non-null values. */
  total_tokens: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  is_grounded: boolean;
  uncertainty_flag: boolean;
  grounding_notes: string | null;
}

export interface StreamErrorData {
  code: string;
  detail: string;
  field?: string | null;
  [metadata: string]: unknown;
}

export type StreamEvent =
  | { type: "start"; data: StreamStartMeta }
  | { type: "token"; data: StreamTokenData }
  | { type: "citation"; data: Citation }
  | { type: "done"; data: StreamDoneMeta }
  | { type: "error"; data: StreamErrorData };

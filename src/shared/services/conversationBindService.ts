/**
 * Conversation bind service (FE-35, Spec v2 §4.1; the bind/rebind half of
 * FE-27 that Spec v2 kept in the extension).
 *
 * Wraps `POST /ai/conversations/{id}/bind` (`{ reading_session_id, page_url }`)
 * and maps every documented outcome to an explicit result kind — callers
 * NEVER see a thrown bind error and NEVER force a binding:
 *  - `200`                → `bound`
 *  - `400 TAB_CONTEXT_MISMATCH` → `mismatch` (the conversation's stored
 *    page_url differs — "Start new conversation", binding is NEVER forced,
 *    and this service never alters the inbound page_url to force a match)
 *  - `409 CONVERSATION_BUSY`    → `busy` (streaming in another tab — modal)
 *  - `503 SERVICE_DEGRADED`     → `degraded` (Redis coordination down —
 *    silent-retry banner path; the index entry is kept for a later retry)
 *  - `404 CONVERSATION_NOT_FOUND` → `not-found` (stale index entry)
 *  - offline / network / other  → `unreachable`
 *
 * Also maps the conversation's recent messages (`GET /conversations/{id}/messages`,
 * newest page first, reversed to chronological) into panel `ChatTurn`s so a
 * resumed conversation visibly continues in the feed.
 */
import { ApiError } from "@/shared/services/apiClient";
import { api } from "@/shared/services/apiClient";
import type { UUID } from "@/shared/types/api";
import type { ChatTurn } from "@/shared/stores/useChatStore";

export type BindOutcome =
  | { kind: "bound"; conversationId: UUID }
  | { kind: "mismatch" }
  | { kind: "busy" }
  | { kind: "degraded" }
  | { kind: "not-found" }
  | { kind: "unreachable" };

export interface BindInput {
  conversationId: UUID;
  readingSessionId: UUID;
  pageUrl: string;
}

interface BindResponse {
  conversation_id: UUID;
  reading_session_id: UUID;
  is_bound: boolean;
}

/**
 * Bind a reading session to an existing conversation. The `page_url` is
 * passed through UNCHANGED — auto-rebind never rewrites it to force a
 * match (FE-35 acceptance); a mismatch is returned, not "fixed".
 */
export async function bindConversation(input: BindInput): Promise<BindOutcome> {
  if (!input.conversationId || !input.readingSessionId || !input.pageUrl) {
    return { kind: "unreachable" };
  }
  try {
    const data = await api<BindResponse>(
      `/ai/conversations/${input.conversationId}/bind`,
      {
        method: "POST",
        json: {
          reading_session_id: input.readingSessionId,
          page_url: input.pageUrl,
        },
      },
    );
    return { kind: "bound", conversationId: data.conversation_id ?? input.conversationId };
  } catch (error) {
    if (error instanceof ApiError) {
      switch (error.code) {
        case "TAB_CONTEXT_MISMATCH":
          return { kind: "mismatch" };
        case "CONVERSATION_BUSY":
          return { kind: "busy" };
        case "SERVICE_DEGRADED":
          return { kind: "degraded" };
        case "CONVERSATION_NOT_FOUND":
          return { kind: "not-found" };
        default:
          return { kind: "unreachable" };
      }
    }
    return { kind: "unreachable" }; // offline / aborted / unknown — never throw
  }
}

// ---------------------------------------------------------------------------
// Message backfill (resumed conversations visibly continue)
// ---------------------------------------------------------------------------

interface ChatMessage {
  id: UUID;
  sender_role: string;
  content: string;
  provider_used: string | null;
  model_used: string | null;
  created_at: string;
}

/**
 * Load the most recent page of the conversation's messages and map them to
 * `ChatTurn`s (chronological). `null` on any failure — a resumed feed may
 * start empty rather than block the surface.
 */
export async function loadRecentMessages(
  conversationId: UUID,
  pageSize = 50,
): Promise<ChatTurn[] | null> {
  try {
    const data = await api<{ items: ChatMessage[] }>(
      `/conversations/${conversationId}/messages?page=1&page_size=${pageSize}&order=desc`,
    );
    const items = Array.isArray(data.items) ? data.items : [];
    return items
      .slice()
      .reverse() // desc → chronological
      .map((message): ChatTurn => ({
        id: message.id,
        role: message.sender_role === "user" ? "user" : "assistant",
        text: message.content ?? "",
        createdAt: message.created_at,
        streaming: false,
        citations: [],
        provider: message.provider_used ?? undefined,
        model: message.model_used ?? undefined,
      }));
  } catch {
    return null;
  }
}

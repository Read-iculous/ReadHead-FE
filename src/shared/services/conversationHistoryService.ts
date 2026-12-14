/**
 * Conversation history service (FE-27, Spec v2 §4.1/§4.6) — the extension's
 * read side of the conversation endpoints (contract §2.6). The write side for
 * binding lives in `conversationBindService.ts`; settings-style sync writes
 * stay out of scope here.
 *
 *  - `GET /conversations`            → `PageData<ConversationHistoryItem>`
 *    (soft-deleted rows never appear — BE filters `is_deleted`)
 *  - `GET /conversations/{id}/messages` → paginated, `order=asc|desc`
 *  - `PATCH /conversations/{id}`     → rename (`{ title }`, 1..255, no version)
 *  - `DELETE /conversations/{id}`    → 204; streaming → `409 CONVERSATION_BUSY`
 *  - `DELETE /conversations`         → bulk wipe `{deleted_count, skipped_streaming}`
 *    (reading history is NOT affected — FR-HIS-10)
 *
 * Errors are THROWN as `ApiError` on purpose: the UI maps them explicitly
 * (busy / not-found / validation) instead of silently swallowing them.
 */
import { api, apiEnvelope } from "@/shared/services/apiClient";
import type { PageData, UUID } from "@/shared/types/api";

/** `GET /conversations` row (contract §2.6 ConversationResponse, read fields). */
export interface ConversationHistoryItem {
  id: UUID;
  title: string;
  page_url: string | null;
  page_title: string | null;
  reading_session_id: UUID | null;
  version: number;
  created_at: string;
  updated_at: string;
}

/** `GET /conversations/{id}/messages` row (read fields only). */
export interface HistoryMessage {
  id: UUID;
  sender_role: string;
  content: string;
  provider_used: string | null;
  model_used: string | null;
  created_at: string;
}

export async function fetchConversationPage(params: {
  page?: number;
  pageSize?: number;
  search?: string;
}): Promise<PageData<ConversationHistoryItem>> {
  return api<PageData<ConversationHistoryItem>>("/conversations", {
    query: {
      page: params.page ?? 1,
      page_size: params.pageSize ?? 20,
      search: params.search?.trim() || undefined,
    },
  });
}

export async function fetchMessagePage(
  conversationId: UUID,
  params: { page?: number; pageSize?: number; order?: "asc" | "desc" } = {},
): Promise<PageData<HistoryMessage>> {
  return api<PageData<HistoryMessage>>(`/conversations/${conversationId}/messages`, {
    query: {
      page: params.page ?? 1,
      page_size: params.pageSize ?? 50,
      order: params.order ?? "desc",
    },
  });
}

/** `PATCH /conversations/{id}` — contract: title 1..255 chars, NO version. */
export async function renameConversationTitle(
  conversationId: UUID,
  title: string,
): Promise<ConversationHistoryItem> {
  return api<ConversationHistoryItem>(`/conversations/${conversationId}`, {
    method: "PATCH",
    json: { title },
  });
}

/** `DELETE /conversations/{id}` — 204; busy (streaming) answers 409. */
export async function deleteConversationById(conversationId: UUID): Promise<void> {
  await api(`/conversations/${conversationId}`, { method: "DELETE" });
}

export interface BulkWipeResult {
  deleted_count: number;
  skipped_streaming: number;
}

/** `DELETE /conversations` — conversations only; reading history untouched. */
export async function deleteAllConversationsBulk(): Promise<BulkWipeResult> {
  const result = await apiEnvelope<BulkWipeResult>("/conversations", { method: "DELETE" });
  return result.data ?? { deleted_count: 0, skipped_streaming: 0 };
}

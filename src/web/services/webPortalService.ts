/**
 * Web portal user + analytics services (FE-20) — Bearer JWT client layer
 * over the backend-contract account/analytics endpoints. All date-range
 * params are transmitted as UTC `YYYY-MM-DD` (§7.10 convention), never the
 * browser-local day boundary.
 */
import { api, apiEnvelope, ApiError } from "@/shared/services/apiClient";
import { getAccessToken } from "@/web/auth/tokenStore";
import { notifyExtensionSettingsChanged } from "@/web/auth/extensionHandoff";
import type { User } from "@/shared/types/auth";
import type {
  ApiKeyCreateRequest,
  ApiKeyMeta,
  ApiKeyTestRequest,
  ApiKeyTestResult,
  Settings,
  SettingsPatch,
} from "@/shared/types/settings";
import type { Provider } from "@/shared/types/api";
import type {
  SystemFeedbackCategory,
  SystemFeedbackItem,
  SystemFeedbackPage,
} from "@/web/types/admin";
import type {
  ConversationMessage,
  ConversationSummary,
  Page,
  QuizDetailView,
  QuizHistoryRow,
  QuizStatusFilter,
} from "@/web/types/portal";
import type {
  DomainInsight,
  HistoryPage,
  QuizStats,
  ReadingStats,
  UsagePeriod,
  UsageResponse,
} from "@/shared/types/analytics";
import type { HighlightColor, HighlightItem } from "@/shared/types/highlights";

/** Bearer options helper — every authed portal call goes through this. */
function bearer(): { bearer: string } {
  const token = getAccessToken();
  if (!token) throw new ApiError(401, { code: "UNAUTHORIZED", detail: "Session expired." });
  return { bearer: token };
}

// ---------------------------------------------------------------------------
// Account (§2 / §4.1 / ui AccountSettings)
// ---------------------------------------------------------------------------

/** `POST /auth/verify-email/resend` (F04-C1) — authenticated call so the BE
 * resolves the caller's current (pending) address via email_for_principal and
 * actually dispatches; anonymous body-less calls are answered neutrally
 * WITHOUT sending anything (§2.7.1 anti-enumeration). */
export async function resendVerificationEmail(): Promise<void> {
  await api("/auth/verify-email/resend", { method: "POST", ...bearer(), json: {} });
}

/** `PATCH /users/me` — change email (requires current_password) or full_name. */
export async function patchMe(patch: {
  email?: string;
  full_name?: string;
  current_password?: string;
}): Promise<User> {
  return api<User>("/users/me", { method: "PATCH", ...bearer(), json: patch });
}

/** `PATCH /users/me/password` - 200 revokes all OTHER sessions.
 * Dual-auth (BE-29): `currentPassword` is null when an OAuth-only account
 * sets a FIRST-TIME password (no current secret exists to verify). */
export async function patchPassword(
  currentPassword: string | null,
  newPassword: string,
): Promise<void> {
  const json: Record<string, unknown> = { new_password: newPassword };
  if (currentPassword !== null) json.current_password = currentPassword;
  await api("/users/me/password", {
    method: "PATCH",
    ...bearer(),
    json,
  });
}

/**
 * `DELETE /users/me` — password accounts MUST include the password; OAuth-only
 * accounts omit it. On success the caller purges local state → `/goodbye`.
 */
export async function deleteAccount(password: string | null): Promise<void> {
  const json: Record<string, unknown> = { confirmation: "DELETE_ACCOUNT" };
  if (password) json.password = password;
  await apiEnvelope("/users/me", { method: "DELETE", ...bearer(), json });
}

/**
 * `GET /users/me/export` (GDPR bundle, `Content-Disposition: attachment`).
 * Rate limited 5/min — `429 RATE_LIMIT_EXCEEDED` propagates for the button
 * countdown.
 */
export async function downloadGdprExport(): Promise<void> {
  const origin = new URL(window.location.origin);
  const apiBase = (import.meta.env.VITE_API_BASE_URL || "http://localhost:8000").replace(/\/$/, "");
  void origin;
  const response = await fetch(`${apiBase}/api/v1/users/me/export`, {
    headers: { Authorization: `Bearer ${getAccessToken() ?? ""}` },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as
      | { detail?: string; code?: string }
      | null;
    throw new ApiError(response.status, {
      code: body?.code ?? "EXPORT_FAILED",
      detail: body?.detail ?? "Export failed.",
    });
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "readhead-export.json";
  anchor.click();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// Analytics (§4.2 — explicit metric→endpoint sources)
// ---------------------------------------------------------------------------

/** F08-C1 + owner request 2026-12-16: `day`/`week`/`month` pass an explicit
 * window (day = per-day rows the FE groups; week = 7 days; month = 12
 * months, BE ceiling 366 days). `hour` takes an ANCHOR DAY + the user's tz
 * offset (F-MODEL-3, diag 2026-12-19): the BE returns the 24 UTC hour
 * buckets covering that LOCAL calendar day — the old rolling-24h window
 * silently dropped yesterday-evening rows after local midnight, emptying
 * the "Ngày" line chart every morning. */
export async function fetchUsage(
  period: UsagePeriod,
  from?: string,
  to?: string,
  hourDate?: string,
  tzOffsetMinutes?: number,
): Promise<UsageResponse> {
  return api<UsageResponse>("/users/me/usage", {
    ...bearer(),
    query: {
      period,
      from,
      to,
      date: hourDate,
      tz_offset_minutes: tzOffsetMinutes,
    },
  });
}

export async function fetchReadingStats(from?: string, to?: string): Promise<ReadingStats> {
  return api<ReadingStats>("/reading/history/stats", { ...bearer(), query: { from, to } });
}

export async function fetchDomainInsights(from?: string, to?: string): Promise<{ items: DomainInsight[] }> {
  return api<{ items: DomainInsight[] }>("/users/me/reading-insights", { ...bearer(), query: { from, to } });
}

export async function fetchQuizStats(
  from?: string,
  to?: string,
  bucket: "day" | "hour" = "day",
  hourDate?: string,
  tzOffsetMinutes?: number,
): Promise<QuizStats> {
  return api<QuizStats>("/quiz/stats", {
    ...bearer(),
    query: {
      from,
      to,
      bucket,
      date: hourDate,
      tz_offset_minutes: tzOffsetMinutes,
    },
  });
}

// ---------------------------------------------------------------------------
// Reading history (§4.2 dashboard — filters are QUERY PARAMS, BE-28)
// ---------------------------------------------------------------------------

export async function fetchHistory(params: {
  page?: number;
  search?: string;
  from?: string;
  to?: string;
  domain?: string;
}): Promise<HistoryPage> {
  return api<HistoryPage>("/reading/history", {
    ...bearer(),
    query: {
      page: params.page ?? 1,
      page_size: 20,
      search: params.search || undefined,
      from: params.from || undefined,
      to: params.to || undefined,
      domain: params.domain || undefined,
    },
  });
}

/** `DELETE /reading/history` — clear ALL browsing logs (FR-HIS-05). */
export async function clearAllHistory(): Promise<void> {
  await api("/reading/history", { method: "DELETE", ...bearer() });
}

// ---------------------------------------------------------------------------
// Saved highlights (§4.5, FE-20 — REST via Bearer, not the extension service)
// ---------------------------------------------------------------------------

export async function fetchWebHighlights(): Promise<HighlightItem[]> {
  const items: HighlightItem[] = [];
  let page = 1;
  for (;;) {
    const result = await api<{ items: HighlightItem[]; total_pages: number }>(
      "/reading/highlights",
      { ...bearer(), query: { page, page_size: 100 } },
    );
    items.push(...result.items.filter((item) => !item.is_deleted));
    if (page >= result.total_pages) return items;
    page += 1;
  }
}

/**
 * Server-backed page for `/highlights` (§4.5, validation 08 F01-C7): the BE
 * paginates with an optional `page_url` filter — no fetch-all on the portal
 * page (the fetch-all helper above stays for data export only). page_size=100
 * is the BE router cap (`Query(20, ge=1, le=100)`) — the spec's "200/page"
 * cannot be sent; 100/page is the contract ceiling.
 */
export async function fetchWebHighlightsPage(params: {
  page?: number;
  page_url?: string;
}): Promise<Page<HighlightItem>> {
  return api<Page<HighlightItem>>("/reading/highlights", {
    ...bearer(),
    query: {
      page: params.page ?? 1,
      page_size: 100,
      page_url: params.page_url || undefined,
    },
  });
}

/** Optimistic PATCH — color/note; the caller applies the server row back. */
export async function patchWebHighlight(
  id: string,
  patch: { user_note?: string | null; color?: HighlightColor },
): Promise<HighlightItem> {
  return api<HighlightItem>(`/reading/highlights/${id}`, {
    method: "PATCH",
    ...bearer(),
    json: patch,
  });
}

export async function deleteWebHighlight(id: string): Promise<void> {
  await api(`/reading/highlights/${id}`, { method: "DELETE", ...bearer() });
}

/** UTC `YYYY-MM-DD` for a Date (the portal's date-range convention). */
export function utcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Conversations (§4.6, FE-38 — full PageData counters via BE `paginate()`)
// ---------------------------------------------------------------------------

export async function fetchConversations(params: {
  page?: number;
  search?: string;
}): Promise<Page<ConversationSummary>> {
  return api<Page<ConversationSummary>>("/conversations", {
    ...bearer(),
    query: { page: params.page ?? 1, page_size: 20, search: params.search || undefined },
  });
}

/** `order=asc` pages are fetched progressively for the "load older" scroll. */
export async function fetchConversationMessages(
  id: string,
  params: { page?: number; order?: "asc" | "desc" },
): Promise<Page<ConversationMessage>> {
  return api<Page<ConversationMessage>>(`/conversations/${id}/messages`, {
    ...bearer(),
    query: { page: params.page ?? 1, page_size: 50, order: params.order ?? "asc" },
  });
}

/** `PATCH /conversations/{id}` — title 1-255; deliberately NO version. */
export async function renameConversation(id: string, title: string): Promise<ConversationSummary> {
  return api<ConversationSummary>(`/conversations/${id}`, {
    method: "PATCH",
    ...bearer(),
    json: { title },
  });
}

/** `204`; an in-flight conversation stream answers `409 CONVERSATION_BUSY`. */
export async function deleteConversation(id: string): Promise<void> {
  await api(`/conversations/${id}`, { method: "DELETE", ...bearer() });
}

/** Bulk wipe — history is NOT affected; the result reports skipped streams. */
export async function deleteAllConversations(): Promise<{
  deleted_count: number;
  skipped_streaming: number;
}> {
  const result = await apiEnvelope<{
    deleted_count: number;
    skipped_streaming: number;
  }>("/conversations", { method: "DELETE", ...bearer() });
  return result.data ?? { deleted_count: 0, skipped_streaming: 0 };
}

// ---------------------------------------------------------------------------
// Quiz (§4.7, FE-38 — history + review; NEVER fabricate a retry button)
// ---------------------------------------------------------------------------

/** `from`/`to` must be sent TOGETHER or both omitted (BE validation rule). */
export async function fetchQuizHistory(params: {
  page?: number;
  from?: string;
  to?: string;
  status?: QuizStatusFilter;
  domain?: string;
}): Promise<Page<QuizHistoryRow>> {
  const pair = params.from && params.to ? { from: params.from, to: params.to } : {};
  return api<Page<QuizHistoryRow>>("/quiz", {
    ...bearer(),
    query: {
      page: params.page ?? 1,
      page_size: 20,
      ...pair,
      domain: params.domain || undefined,
      status: params.status && params.status !== "all" ? params.status : undefined,
    },
  });
}

/**
 * `GET /quiz/{id}` — unsubmitted reviews hide the answer key (BE omits the
 * fields); `404 QUIZ_NOT_FOUND` (Privacy TTL) propagates for the empty state.
 */
export async function fetchQuizDetail(quizId: string): Promise<QuizDetailView> {
  return api<QuizDetailView>(`/quiz/${quizId}`, { ...bearer() });
}

// ---------------------------------------------------------------------------
// BYOK vault (§4.3 — fetched SEPARATELY, never part of /sync; last-write-wins)
// ---------------------------------------------------------------------------

export async function fetchApiKeys(): Promise<ApiKeyMeta[]> {
  return api<ApiKeyMeta[]>("/api-keys", { ...bearer() });
}

export async function createApiKey(request: ApiKeyCreateRequest): Promise<ApiKeyMeta> {
  return api<ApiKeyMeta>("/api-keys", { method: "POST", ...bearer(), json: request });
}

/** Probe WITHOUT saving anything (BE-34) — the "Test Key" button. */
export async function testApiKey(request: ApiKeyTestRequest): Promise<ApiKeyTestResult> {
  return api<ApiKeyTestResult>("/api-keys/test", { method: "POST", ...bearer(), json: request });
}

/** Re-validate an ALREADY-SAVED key (stale-badge action, §4.3). */
export async function validateApiKey(provider: Provider): Promise<ApiKeyTestResult> {
  return api<ApiKeyTestResult>(`/api-keys/${provider}/validate`, { method: "POST", ...bearer() });
}

/**
 * `204`; deleting the default provider resets `default_provider` to null on
 * the BE (streams then fail `400 NO_ACTIVE_API_KEY` until a new key lands).
 */
export async function deleteApiKey(provider: Provider): Promise<void> {
  await api(`/api-keys/${provider}`, { method: "DELETE", ...bearer() });
}

// ---------------------------------------------------------------------------
// Cloud settings (§4.3/§4.4 — direct Bearer writes; the extension-side
// useSettingsStore store is X-User-ID identity-gated, so the portal drives
// GET/PATCH /users/me/settings itself with the same version discipline)
// ---------------------------------------------------------------------------

export async function fetchMySettings(): Promise<Settings> {
  return api<Settings>("/users/me/settings", { ...bearer() });
}

/**
 * `{version, ...patch}` — no `id`/`updated_at`, no nulls; the accessibility
 * profile is always sent as the FULL merged object. `409
 * SETTINGS_VERSION_CONFLICT` (with `server_record`) propagates for the
 * resolve dialog — the portal NEVER overwrites silently.
 */
export async function patchMySettings(patch: SettingsPatch): Promise<Settings> {
  const saved = await api<Settings>("/users/me/settings", {
    method: "PATCH",
    ...bearer(),
    json: patch,
  });
  // L3: the extension applies the change now, not at its next 15-min tick.
  void notifyExtensionSettingsChanged();
  return saved;
}


/* F-FDBK � system feedback from the portal account page. Free-form
 * suggestions / bug reports reviewed by admins (`/admin/system-feedback`);
 * NOT the per-message AI rating channel (`/ai/feedback`). */

export async function submitSystemFeedback(input: {
  category: SystemFeedbackCategory;
  message: string;
  page_url?: string;
}): Promise<SystemFeedbackItem> {
  return api<SystemFeedbackItem>("/users/me/feedback", {
    method: "POST",
    ...bearer(),
    json: {
      category: input.category,
      message: input.message,
      page_url: input.page_url,
    },
  });
}

/** The owner's own submissions � shown with their triage status on the
 * account page so the user can see an admin picked the report up. */
export async function fetchMySystemFeedback(page = 1): Promise<SystemFeedbackPage> {
  return api<SystemFeedbackPage>("/users/me/feedback", {
    ...bearer(),
    query: { page, page_size: 10 },
  });
}

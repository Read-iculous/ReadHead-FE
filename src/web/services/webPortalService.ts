/**
 * Web portal user + analytics services (FE-20) — Bearer JWT client layer
 * over the backend-contract account/analytics endpoints. All date-range
 * params are transmitted as UTC `YYYY-MM-DD` (§7.10 convention), never the
 * browser-local day boundary.
 */
import { api, apiEnvelope, ApiError } from "@/shared/services/apiClient";
import { getAccessToken } from "@/web/auth/tokenStore";
import type { User } from "@/shared/types/auth";
import type {
  DomainInsight,
  HistoryPage,
  QuizStats,
  ReadingStats,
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

/** `PATCH /users/me` — change email (requires current_password) or full_name. */
export async function patchMe(patch: {
  email?: string;
  full_name?: string;
  current_password?: string;
}): Promise<User> {
  return api<User>("/users/me", { method: "PATCH", ...bearer(), json: patch });
}

/** `PATCH /users/me/password` — 200 revokes all OTHER sessions. */
export async function patchPassword(currentPassword: string, newPassword: string): Promise<void> {
  await api("/users/me/password", {
    method: "PATCH",
    ...bearer(),
    json: { current_password: currentPassword, new_password: newPassword },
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

export async function fetchUsage(period: "day" | "month"): Promise<UsageResponse> {
  return api<UsageResponse>("/users/me/usage", { ...bearer(), query: { period } });
}

export async function fetchReadingStats(from?: string, to?: string): Promise<ReadingStats> {
  return api<ReadingStats>("/reading/history/stats", { ...bearer(), query: { from, to } });
}

export async function fetchDomainInsights(from?: string, to?: string): Promise<{ items: DomainInsight[] }> {
  return api<{ items: DomainInsight[] }>("/users/me/reading-insights", { ...bearer(), query: { from, to } });
}

export async function fetchQuizStats(from?: string, to?: string): Promise<QuizStats> {
  return api<QuizStats>("/quiz/stats", { ...bearer(), query: { from, to } });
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


/**
 * Admin portal services (FE-21) — Bearer JWT layer over backend-contract
 * §2.8. All mutation error codes (403 revocation / 400 self+lockout / 404
 * gone) propagate as `ApiError` for the pages' specific handling.
 */
import { api, apiEnvelope, ApiError } from "@/shared/services/apiClient";
import { getAccessToken } from "@/web/auth/tokenStore";
import type {
  AdminFeedbackPage,
  AdminTelemetry,
  AdminUserStatus,
  AdminUsersPage,
  TelemetryTimeframe,
  SystemFeedbackCategory,
  SystemFeedbackItem,
  SystemFeedbackPage,
  SystemFeedbackStatus,
} from "@/web/types/admin";

function bearer(): { bearer: string } {
  const token = getAccessToken();
  if (!token) throw new ApiError(401, { code: "UNAUTHORIZED", detail: "Session expired." });
  return { bearer: token };
}

/** `GET /admin/telemetry?timeframe=24h|7d|30d` — 503 SERVICE_DEGRADED propagates. */
export async function fetchAdminTelemetry(timeframe: TelemetryTimeframe): Promise<AdminTelemetry> {
  return api<AdminTelemetry>("/admin/telemetry", { ...bearer(), query: { timeframe } });
}

/** `GET /admin/users` — server-side search composes with status AND pagination. */
export async function fetchAdminUsers(params: {
  page?: number;
  status?: AdminUserStatus | "";
  search?: string;
}): Promise<AdminUsersPage> {
  return api<AdminUsersPage>("/admin/users", {
    ...bearer(),
    query: {
      page: params.page ?? 1,
      page_size: 50,
      status: params.status || undefined,
      search: params.search || undefined,
    },
  });
}

/** `PATCH /admin/users/{id}/status` — returns the authoritative new status. */
export async function patchAdminUserStatus(
  id: string,
  status: AdminUserStatus,
): Promise<{ user_id: string; new_status: AdminUserStatus }> {
  return api<{ user_id: string; new_status: AdminUserStatus }>(
    `/admin/users/${id}/status`,
    { method: "PATCH", ...bearer(), json: { status } },
  );
}

/**
 * `POST /admin/users/{id}/send-reset-link` — no body. Success is ALWAYS the
 * neutral anti-enumeration message (the admin never learns target existence).
 */
export async function sendAdminResetLink(id: string): Promise<string> {
  // apiEnvelope: the envelope's `message` carries meaning here (neutral
  // anti-enumeration success copy).
  const { message } = await apiEnvelope<unknown>(`/admin/users/${id}/send-reset-link`, {
    method: "POST",
    ...bearer(),
    json: {},
  });
  return message ?? "If that account exists, a reset link has been sent.";
}

/**
 * `GET /admin/feedback` — paginated stream; no aggregate endpoint exists.
 * Optional server-side filters (finding F06-C9): `rating` and `report_reason`
 * narrow the stream so admins can review, e.g., only hallucination reports.
 */
export async function fetchAdminFeedback(
  page = 1,
  filters: { rating?: "helpful" | "unhelpful"; reason?: string } = {},
): Promise<AdminFeedbackPage> {
  return api<AdminFeedbackPage>("/admin/feedback", {
    ...bearer(),
    query: {
      page,
      page_size: 50,
      rating: filters.rating || undefined,
      report_reason: filters.reason || undefined,
    },
  });
}

/**
 * F-FDBK � `GET /admin/system-feedback`: the free-form portal feedback
 * stream (bug reports / suggestions), enriched with submitter emails by
 * the BE; filterable by triage status and category.
 */
export async function fetchAdminSystemFeedback(
  page = 1,
  filters: { status?: SystemFeedbackStatus | ""; category?: SystemFeedbackCategory | "" } = {},
): Promise<SystemFeedbackPage> {
  return api<SystemFeedbackPage>("/admin/system-feedback", {
    ...bearer(),
    query: {
      page,
      page_size: 50,
      status: filters.status || undefined,
      category: filters.category || undefined,
    },
  });
}

/** F-FDBK � `PATCH /admin/system-feedback/{id}`: move one submission through
 * the open ? read ? resolved triage lifecycle; returns the updated row. */
export async function patchAdminSystemFeedbackStatus(
  id: string,
  status: SystemFeedbackStatus,
): Promise<SystemFeedbackItem> {
  return api<SystemFeedbackItem>(`/admin/system-feedback/${id}`, {
    method: "PATCH",
    ...bearer(),
    json: { status },
  });
}

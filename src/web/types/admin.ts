/**
 * Admin portal contracts (FE-21) — backend-contract §2.8. Aggregate counters
 * ONLY: no endpoint ever carries user reading text, and the FE never renders
 * one (strict privacy isolation). Role is display-only (ADR-019 — role
 * changes are CLI-owned on the BE; the FE renders no role control).
 */
import type { ISODateTime, UUID } from "@/shared/types/api";
import type { AIFeedbackRecord } from "@/shared/types/feedback";

export type AdminUserStatus = "active" | "suspended" | "banned";

export const ADMIN_USER_STATUSES: readonly AdminUserStatus[] = ["active", "suspended", "banned"];

/** `GET /admin/users` row — no last-activity field exists on the BE. */
export interface AdminUserView {
  id: UUID;
  email: string;
  full_name: string | null;
  /** Display-only — role management is CLI-only (BE ADR-019). */
  role: string;
  created_at: ISODateTime;
  status: AdminUserStatus;
}

export interface AdminUsersPage {
  items: AdminUserView[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export type TelemetryTimeframe = "24h" | "7d" | "30d";

/** `GET /admin/telemetry?timeframe=` — provider_split keys are provider names. */
export interface AdminTelemetry {
  total_requests: number;
  provider_split: Record<string, number>;
  /** Fraction of total_requests. */
  error_rate: number;
  /**
   * Per-cause rates (429 / 401 / 504) — Live since BE-27. OPTIONAL: a BE
   * predating BE-27 omits the field; the FE then renders only the total
   * error rate and NEVER fabricates zero buckets.
   */
  error_breakdown?: {
    rate_limit: number;
    unauthorized: number;
    upstream_timeout: number;
  };
  avg_latency_ms: number;
}

export type AdminFeedbackPage = {
  items: AIFeedbackRecord[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
};

/* F-FDBK — system feedback (portal account page → admin triage). Distinct
 * from AiFeedbackRecord: free-form suggestions/bug reports, not AI ratings. */

export type SystemFeedbackStatus = "open" | "read" | "resolved";

export const SYSTEM_FEEDBACK_STATUSES: readonly SystemFeedbackStatus[] = [
  "open",
  "read",
  "resolved",
];

export type SystemFeedbackCategory = "bug" | "suggestion" | "question" | "other";

export const SYSTEM_FEEDBACK_CATEGORIES: readonly SystemFeedbackCategory[] = [
  "bug",
  "suggestion",
  "question",
  "other",
];

export interface SystemFeedbackItem {
  id: UUID;
  user_id: UUID;
  category: SystemFeedbackCategory;
  message: string;
  page_url: string | null;
  status: SystemFeedbackStatus;
  /** Admin list only — the owner's own list omits it (they know who they are). */
  user_email?: string | null;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

export interface SystemFeedbackPage {
  items: SystemFeedbackItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

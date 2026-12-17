/**
 * Web dashboard analytics contracts (FE-20) — backend-contract §2.6/§2.8
 * shapes for the overview cards. Metric → endpoint mapping is explicit
 * (nothing is derived client-side from paginated lists):
 *   - AI usage chart      → GET /users/me/usage?period=day|week|month|hour
 *   - Quiz progress chart → GET /quiz/stats?from&to&bucket=day|hour
 *   - Quiz history table  → GET /quiz
 *   - Articles/week, total reading time, top domains, recent documents
 *                         → GET /reading/history/stats?from&to
 *   - Quiz accuracy       → GET /quiz/stats (overall.avg_score)
 *   - Domain Insights     → GET /users/me/reading-insights?from&to
 */
import type { ISODateTime, UUID } from "./api";

/** `GET /users/me/usage` — one row per (day, provider, model). In `hour`
 * mode the row is per (UTC hour, provider, model) and `date` carries the
 * ISO UTC hour (owner request 2026-12-16, last-24-hours chart). */
export interface UsageItem {
  date: string;
  provider: string;
  model: string;
  request_count: number;
  input_tokens: number;
  output_tokens: number;
}

export type UsagePeriod = "day" | "week" | "month" | "hour";

export interface UsageResponse {
  period: UsagePeriod;
  items: UsageItem[];
}

/** `GET /reading/history/stats` — the overview metric source of truth. */
export interface ReadingStats {
  articles_count: number;
  total_reading_time_seconds: number;
  top_domains: Array<{ domain: string; visits: number; reading_time_seconds: number }>;
  recent: Array<{
    id: UUID;
    page_url: string;
    page_title: string | null;
    reading_time_seconds: number;
    visited_at: ISODateTime;
  }>;
}

/** `GET /users/me/reading-insights` — Domain Insights card rows. `quiz_trend`
 * mirrors the BE rule engine vocabulary (`improving`/`declining`/`stable`,
 * insight_service._trend) — never the raw UI arrows. */
export interface DomainInsight {
  domain: string;
  avg_quiz_score: number | null;
  quiz_trend: "improving" | "declining" | "stable" | null;
  assist_request_rate: number | null;
  difficulty_signal: "none" | "low" | "medium" | "high";
  sample_size: number;
  has_sufficient_data: boolean;
}

/** `GET /quiz/stats` — quiz progress chart + accuracy metric. */
export interface QuizStats {
  days: Array<{ date: string; attempts: number; avg_score: number }>;
  overall: { total_submitted: number; avg_score: number };
}

/** `GET /reading/history` row (BE §7.5 — `visited_at`, NOT `created_at`). */
export interface HistoryItem {
  id: UUID;
  page_url: string;
  page_title: string | null;
  cached_summary: string | null;
  reading_time_seconds: number;
  visited_at: ISODateTime;
}

export interface HistoryPage {
  items: HistoryItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

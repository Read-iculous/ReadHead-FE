/**
 * Portal data contracts for the FE-38 sub-pages (web-dashboard.md §4.6/§4.7) —
 * shapes come straight from the BE `paginate()` envelope
 * (extension-backend-contract.md §8/§9, synced `0de3e85`).
 */
import type { ISODateTime, UUID } from "@/shared/types/api";
import type { QuizQuestion } from "@/shared/types/quiz";

/** Standard `Page<T>` envelope — every list endpoint returns the full counters. */
export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

/** `GET /conversations` row — note: NO `message_count` exists on the BE. */
export interface ConversationSummary {
  id: UUID;
  title: string;
  page_url: string | null;
  page_title: string | null;
  /** Used for the "Open page" action (§4.6); null for chats started off-page. */
  reading_session_id: UUID | null;
  version: number;
  is_deleted: boolean;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

/** `GET /conversations/{id}/messages` row — history has NO citation array. */
export interface ConversationMessage {
  id: UUID;
  sender_role: string;
  content: string;
  selected_context: string | null;
  provider_used: string | null;
  model_used: string | null;
  is_grounded: boolean;
  uncertainty_flag: boolean;
  grounding_notes: string | null;
  created_at: ISODateTime;
}

export type QuizStatusFilter = "submitted" | "unsubmitted" | "all";

/** `GET /quiz` row — `score` is the COUNT of correct answers, not a percent. */
export interface QuizHistoryRow {
  id: UUID;
  page_url: string;
  page_title: string | null;
  total_questions: number;
  score: number | null;
  is_submitted: boolean;
  created_at: ISODateTime;
  submitted_at: ISODateTime | null;
}

/**
 * `GET /quiz/{id}` detail. Before submission the BE hides
 * `correct_option`/`explanation` (the fields are simply absent); after
 * submission each question carries `selected_option`/`is_correct` too.
 */
export interface QuizDetailView {
  id: UUID;
  page_url: string;
  page_title: string | null;
  is_submitted: boolean;
  created_at: ISODateTime;
  submitted_at: ISODateTime | null;
  questions: Array<
    QuizQuestion &
      Partial<{ correct_option: number; selected_option: number; is_correct: boolean; explanation: string }>
  >;
  score: number | null;
  total: number | null;
}

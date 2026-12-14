/**
 * AI feedback contracts (FE-14), synced to BE — extension-backend-contract.md
 * §2.5 + backend-contract.md §POST /ai/feedback.
 *
 * Wire discipline:
 *  - `rating` and `report_reason` are CANONICAL enums — the FE never sends
 *    any other value (a stray value is a `422 VALIDATION_ERROR`).
 *  - `report_reason`/`comment` are OPTIONAL: a rating-only submission is
 *    valid and they are OMITTED from the payload entirely (never null).
 *  - `comment` ≤ 4000 chars; the POST is an UPSERT on the assistant message
 *    of the caller — toggling a rating updates the existing record, it never
 *    duplicates (relational integrity for analytics).
 *  - Privacy-Mode messages are ephemeral → feedback can never succeed
 *    (`404 MESSAGE_NOT_FOUND`) — the FE hides the widget proactively.
 */
import type { ISODateTime, UUID } from "./api";

export type AIFeedbackRating = "helpful" | "unhelpful";

export type AIFeedbackReason = "inaccurate" | "hallucination" | "harmful" | "other";

export const AI_FEEDBACK_RATINGS: readonly AIFeedbackRating[] = ["helpful", "unhelpful"];

export const AI_FEEDBACK_REASONS: readonly AIFeedbackReason[] = [
  "inaccurate",
  "hallucination",
  "harmful",
  "other",
];

export const AI_FEEDBACK_COMMENT_MAX = 4000;

export interface AIFeedbackRequest {
  message_id: UUID;
  rating: AIFeedbackRating;
  report_reason?: AIFeedbackReason;
  comment?: string;
}

export interface AIFeedbackRecord {
  id: UUID;
  message_id: UUID;
  rating: AIFeedbackRating;
  report_reason: AIFeedbackReason | null;
  comment: string | null;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

/** Vietnamese labels for the 4 canonical reason chips (popover copy). */
export const AI_FEEDBACK_REASON_LABELS: Record<AIFeedbackReason, string> = {
  inaccurate: "Không chính xác so với bài viết",
  hallucination: "Thông tin không có trong nguồn",
  harmful: "Nội dung không phù hợp / xúc phạm",
  other: "Vấn đề khác (trình bày, độ dài…)",
};

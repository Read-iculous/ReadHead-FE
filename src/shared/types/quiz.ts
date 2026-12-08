/**
 * Quiz contracts (FE-13), synced to BE — extension-backend-contract.md §2.5
 * + api/backend-contract.md §3.
 *
 * Wire discipline:
 *  - `question_id` is a NUMBER; `answers` keys are that id as a STRING and
 *    values are integers 0–3 (never strings/booleans — 422 VALIDATION_ERROR).
 *  - The client NEVER invents ids: answers always derive from the generated
 *    question list.
 *  - `score` from submit is the CORRECT-COUNT, not a percentage.
 *  - Pre-submit payloads hide `correct_option`/`explanation`; only the
 *    submit review carries them.
 */
import type { ISODateTime, UUID } from "./api";

export interface QuizGenerateRequest {
  page_url: string;
  /** ≥ 20 whitespace words, ≤ 102,400 bytes (BE-enforced). */
  page_text: string;
  page_title?: string;
  /** Sensitive-block override for THIS request only (Feature-H confirm). */
  bypass_protection?: boolean;
}

export interface QuizQuestion {
  question_id: number;
  question_text: string;
  options: string[];
}

export interface QuizGenerateResponse {
  quiz_id: UUID;
  questions: QuizQuestion[];
}

export type QuizAnswers = Record<string, number>;

export interface QuizReviewItem {
  question_id: number;
  selected_option: number;
  correct_option: number;
  is_correct: boolean;
  explanation: string;
}

export interface QuizSubmitResponse {
  /** Correct count (not a percentage). */
  score: number;
  total: number;
  review: QuizReviewItem[];
}

export interface QuizHistoryItem {
  id: UUID;
  page_url: string;
  page_title: string | null;
  total_questions: number;
  /** null while unsubmitted — rendered as "Not taken". */
  score: number | null;
  is_submitted: boolean;
  created_at: ISODateTime;
  submitted_at: ISODateTime | null;
}

export interface QuizDetail {
  id: UUID;
  page_url: string;
  page_title: string | null;
  is_submitted: boolean;
  created_at: ISODateTime;
  submitted_at: ISODateTime | null;
  questions: QuizQuestion[];
  score: number | null;
  total: number | null;
}

/** FE-13 client gate: below this the quiz would be meaningless. */
export const MIN_QUIZ_WORDS = 300;

/** Pure word counter (whitespace tokens) for the eligibility gate. */
export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

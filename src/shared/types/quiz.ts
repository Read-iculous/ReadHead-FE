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

/**
 * BE detail (quiz_service.detail) enriches questions with per-answer review
 * data once the quiz is submitted — selected/correct options, correctness
 * and the grounded explanation (BE-22 §6.5).
 */
export interface QuizDetailQuestion extends QuizQuestion {
  selected_option?: number;
  correct_option?: number;
  is_correct?: boolean;
  explanation?: string;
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
  questions: QuizDetailQuestion[];
  score: number | null;
  total: number | null;
}

/** FE-36 client-side quiz card in the chat flow (Spec v2 §4.4). */
export type QuizTurnSource = "page" | "selection" | "auto";

/**
 * Client-side quiz reference attached to a chat turn. BE has NO
 * append-message API — "quiz as a chat message" is rendered CLIENT-SIDE;
 * the authoritative data lives at `GET /quiz/{quiz_id}` (history).
 */
export interface QuizTurnRef {
  quizId: UUID;
  questionCount: number;
  source: QuizTurnSource;
}

/** FE-13 client gate: below this the quiz would be meaningless. */
export const MIN_QUIZ_WORDS = 300;

/** BE-enforced minimum `page_text` for quiz generation (20 whitespace words). */
export const MIN_QUIZ_SOURCE_WORDS = 20;

/**
 * FE-36 auto-gen trigger band (owner decision 18/12, revised): fire EARLY —
 * once the reader has covered the first 200-300 words of the article (not
 * at the 92% bottom, which is the separate FE-13 completion prompt).
 * AUTO_QUIZ_MAX_TRIGGER_WORDS adds a small catch margin because evaluations
 * are throttled (scroll can jump past the band between ticks).
 */
export const AUTO_QUIZ_MIN_WORDS = 200;
export const AUTO_QUIZ_MAX_WORDS = 300;
export const AUTO_QUIZ_MAX_TRIGGER_WORDS = 350;

/**
 * Reading-pace gate: a plausible reader covers 200-300 words in roughly
 * 30s-1m30s (130-400 wpm). The trigger therefore requires a reading span
 * of at least MAX(30s, words ÷ 400wpm) — a 3-second speed-scroll to the
 * same depth can never qualify.
 */
export const AUTO_QUIZ_MIN_SPAN_SECONDS = 30;
export const AUTO_QUIZ_MAX_WPM = 400;

/** Reading span (seconds) required before a quiz may auto-generate. */
export function requiredReadingSpanSeconds(wordsCovered: number): number {
  const seconds = (wordsCovered / AUTO_QUIZ_MAX_WPM) * 60;
  return Math.max(AUTO_QUIZ_MIN_SPAN_SECONDS, seconds);
}

/**
 * Word budget of the generated quiz: exactly the portion the reader has
 * covered, clamped to the 200-300 band (BE needs ≥ 20 words).
 */
export function quizWordBudget(wordsCovered: number): number {
  return Math.min(AUTO_QUIZ_MAX_WORDS, Math.max(AUTO_QUIZ_MIN_WORDS, Math.floor(wordsCovered)));
}

/**
 * Slice the MOST RECENTLY READ words — the window of `budget` words ending
 * at the current covered position (owner refinement 18/12: quiz hỏi về
 * 200-300 từ gần nhất, không phải 200-300 từ đầu bài).
 */
export function sliceRecentWords(text: string, wordsCovered: number, budget: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const end = Math.min(words.length, Math.max(0, Math.floor(wordsCovered)));
  const start = Math.max(0, end - budget);
  return words.slice(start, end).join(" ");
}

/** Pure word counter (whitespace tokens) for the eligibility gate. */
export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

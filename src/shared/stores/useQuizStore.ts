/**
 * Quiz store (FE-13) — clean state machine (TechLead lens):
 *
 *   idle → generating → active → submitting → graded
 *          │              │          │
 *          └─ error states ┴──────────┘ (banner + reset to idle/active;
 *                                          never an infinite spinner,
 *                                          never an auto-retry)
 *
 * Per-tab cache (DevOps lens): the WHOLE machine snapshot persists to
 * `chrome.storage.session` under `quiz_${tabId}_${readingSessionId}` so an
 * accidental panel close does not lose progress and quizzes NEVER bleed
 * across tabs (each tab+session gets its own key).
 *
 * Backend authority (Architecture lens): `POST /quiz/generate` returns
 * questions WITHOUT answers; grading is authoritative on submit. The client
 * derives answers strictly from the generated question list — it never
 * invents ids.
 */
import { create } from "zustand";
import { ApiError, api } from "@/shared/services/apiClient";
import { getSessionStorageAdapter } from "@/shared/services/storageAdapter";
import type { Provider } from "@/shared/types/api";
import { inspectSensitiveText } from "@/shared/services/sensitiveDataInspector";
import { redactedPreviewFor, CHECK_SENSITIVE_MAX_CHARS } from "@/shared/services/preflight";
import { usePreflightStore } from "@/shared/stores/usePreflightStore";
import {
  countWords,
  MIN_QUIZ_WORDS,
  type QuizDetail,
  type QuizGenerateResponse,
  type QuizQuestion,
  type QuizSubmitResponse,
  type QuizAnswers,
} from "@/shared/types/quiz";

export type QuizStatus = "idle" | "generating" | "active" | "submitting" | "graded";

export type QuizErrorKind =
  | "too-short" // client gate: < 300 words
  | "unrepresentative" // 422 UNREPRESENTATIVE_SOURCE — trigger disabled
  | "not-found" // 404 QUIZ_NOT_FOUND (Privacy-Mode Redis TTL expiry)
  | "generic";export interface QuizError {
  kind: QuizErrorKind;
  /** The URL the unrepresentative/short gate applies to (reset on nav). */
  pageUrl?: string;
  detail?: string;
}

export interface QuizState {
  status: QuizStatus;
  quizId: string | null;
  questions: QuizQuestion[];
  answers: QuizAnswers;
  result: { score: number; total: number; review: QuizSubmitResponse["review"] } | null;
  error: QuizError | null;
  /** Questions the submit validator flagged (skipped/invalid). */
  invalidQuestions: number[];
  /** Identity of the cache slot this snapshot belongs to. */
  cacheKey: string | null;
  /** Read-only preview of an unsubmitted history item. */
  previewMode: boolean;

  generate: (input: {
    pageUrl: string;
    pageTitle: string | null;
    pageText: string;
    bypassProtection?: boolean;
    /**
     * F-MODEL-2: the Side Panel ModelSelector selection rides along with
     * the generate call (BE `provider`/`model` overrides). Absent (all
     * content-script triggers) → BE falls back to the account default.
     */
    modelSelection?: { provider: Provider; model: string };
  }) => Promise<void>;
  selectAnswer: (questionId: number, optionIndex: number) => void;
  submit: () => Promise<void>;
  reset: () => void;
  dismissError: () => void;
  /** Load the tab+session cache slot; true when a snapshot was restored. */
  loadFromCache: (tabId: number, readingSessionId: string) => Promise<boolean>;
  /** Read-only history preview (unsubmitted items have no retake path). */
  openPreview: (questions: QuizQuestion[]) => void;
  closePreview: () => void;
  /**
   * Owner report 14/12: history review for SUBMITTED quizzes. BE detail
   * carries the full marked review (selected/correct/is_correct/explanation,
   * BE-22 §6.5) — rebuild `result` client-side and render the same graded
   * view as a fresh submit. Plain `set` (NOT applySnapshot): a history
   * review must never overwrite the active tab's cached in-progress quiz
   * (same discipline as openPreview).
   */
  openReviewFromHistory: (detail: QuizDetail) => void;
}

/** Session cache slot name (spec: `quiz_${tabId}_${reading_session_id}`). */
export function quizCacheKey(tabId: number, readingSessionId: string): string {
  return `quiz_${tabId}_${readingSessionId}`;
}

interface CacheSnapshot {
  status: QuizStatus;
  quizId: string | null;
  questions: QuizQuestion[];
  answers: QuizAnswers;
  result: QuizState["result"];
  error: QuizError | null;
  invalidQuestions: number[];
}

const INITIAL = {
  status: "idle" as QuizStatus,
  quizId: null,
  questions: [],
  answers: {} as QuizAnswers,
  result: null,
  error: null,
  invalidQuestions: [] as number[],
  cacheKey: null,
  previewMode: false,
};

export const useQuizStore = create<QuizState>()((set, get) => {
  const snapshot = (): CacheSnapshot => {
    const state = get();
    return {
      status: state.status,
      quizId: state.quizId,
      questions: state.questions,
      answers: state.answers,
      result: state.result,
      error: state.error,
      invalidQuestions: state.invalidQuestions,
    };
  };

  /** Best-effort session persistence — a cache miss never breaks the flow. */
  const persist = (): void => {
    const { cacheKey } = get();
    if (!cacheKey) return;
    void getSessionStorageAdapter()
      .set(cacheKey, snapshot())
      .catch(() => undefined);
  };

  const applySnapshot = (partial: Partial<QuizState>): void => {
    set(partial);
    persist();
  };

  return {
    ...INITIAL,

    generate: async ({ pageUrl, pageTitle, pageText, bypassProtection, modelSelection }) => {
      // Client eligibility gate FIRST (spec: <300 words → helpful banner).
      if (countWords(pageText) < MIN_QUIZ_WORDS) {
        applySnapshot({
          ...INITIAL,
          cacheKey: get().cacheKey,
          status: "idle",
          error: { kind: "too-short", pageUrl },
        });
        return;
      }
      // A previous UNREPRESENTATIVE_SOURCE for THIS page keeps the trigger
      // disabled — the page state did not change (never auto-retry).
      const previous = get().error;
      if (previous?.kind === "unrepresentative" && previous.pageUrl === pageUrl) {
        return;
      }

      // FE-16 pre-flight (client layer 1): page text is NOT user-editable →
      // a hit opens the strong-warning modal (no Edit path). An explicit
      // override (bypassProtection: true) skips the rescan for THIS request.
      if (!bypassProtection) {
        const local = inspectSensitiveText(pageText.slice(0, 102_400));
        if (local.is_sensitive) {
          applySnapshot({ ...INITIAL, cacheKey: get().cacheKey });
          const redactedPreview = await redactedPreviewFor(
            pageText.slice(0, CHECK_SENSITIVE_MAX_CHARS),
          );
          usePreflightStore.getState().setBlock({
            kind: "sensitive",
            source: "quiz",
            redactedPreview,
            matches: local.matches,
            editable: false,
            editRange: null,
            retry: () => {
              void get().generate({
                pageUrl,
                pageTitle,
                pageText,
                bypassProtection: true,
                modelSelection,
              });
            },
          });
          return;
        }
      }

      applySnapshot({
        ...INITIAL,
        cacheKey: get().cacheKey,
        status: "generating",
        error: null,
      });
      try {
        const response = await api<QuizGenerateResponse>("/quiz/generate", {
          method: "POST",
          json: {
            page_url: pageUrl,
            page_text: pageText.slice(0, 102_400),
            page_title: pageTitle ?? undefined,
            bypass_protection: bypassProtection,
            // F-MODEL-2: the panel's active model choice overrides the
            // account default for THIS generation (absent → BE default).
            provider: modelSelection?.provider,
            model: modelSelection?.model,
          },
        });
        applySnapshot({
          status: "active",
          quizId: response.quiz_id,
          questions: response.questions,
          answers: {},
          result: null,
          error: null,
          invalidQuestions: [],
          previewMode: false,
        });
      } catch (error) {
        if (error instanceof ApiError && error.body?.code === "UNREPRESENTATIVE_SOURCE") {
          applySnapshot({
            status: "idle",
            error: { kind: "unrepresentative", pageUrl, detail: error.body.detail },
          });
          return;
        }
        if (error instanceof ApiError && error.body?.code === "SENSITIVE_DATA_DETECTED") {
          // BE caught what the local scan missed → strong-warning modal with
          // the BE preview; resending stays manual (never auto-submit).
          applySnapshot({ ...INITIAL, cacheKey: get().cacheKey });
          const redactedPreview = await redactedPreviewFor(
            pageText.slice(0, CHECK_SENSITIVE_MAX_CHARS),
          );
          usePreflightStore.getState().setBlock({
            kind: "sensitive",
            source: "quiz",
            redactedPreview,
            matches: [],
            editable: false,
            editRange: null,
            retry: () => {
              void get().generate({
                pageUrl,
                pageTitle,
                pageText,
                bypassProtection: true,
                modelSelection,
              });
            },
          });
          return;
        }
        if (error instanceof ApiError && error.body?.code === "DOMAIN_BLOCKED_BY_PRIVACY") {
          applySnapshot({ ...INITIAL, cacheKey: get().cacheKey });
          usePreflightStore.getState().setBlock({
            kind: "domain",
            detail: "ReadHead đang tắt trên miền này (Privacy Blacklist).",
          });
          return;
        }
        applySnapshot({
          status: "idle",
          error: {
            kind: "generic",
            detail: error instanceof Error ? error.message : "Không tạo được bài kiểm tra.",
          },
        });
      }
    },

    selectAnswer: (questionId, optionIndex) => {
      const { status } = get();
      if (status !== "active" && status !== "submitting") return; // locked post-submit
      applySnapshot({
        answers: { ...get().answers, [String(questionId)]: optionIndex },
        invalidQuestions: get().invalidQuestions.filter((id) => id !== questionId),
      });
    },

    submit: async () => {
      const state = get();
      if (state.status !== "active" || !state.quizId) return;

      // Partial-answer guard (spec): flag skipped questions, never send.
      const unanswered = state.questions
        .map((question) => question.question_id)
        .filter((id) => state.answers[String(id)] === undefined);
      if (unanswered.length > 0) {
        set({ invalidQuestions: unanswered });
        return;
      }

      applySnapshot({ status: "submitting", invalidQuestions: [] });
      try {
        const result = await api<QuizSubmitResponse>(`/quiz/${state.quizId}/submit`, {
          method: "POST",
          json: { answers: state.answers },
        });
        applySnapshot({ status: "graded", result });
      } catch (error) {
        if (error instanceof ApiError) {
          const code = error.body?.code ?? "";
          if (code === "INVALID_ANSWER_SET" || code === "VALIDATION_ERROR") {
            // Reset the sheet to the canonical question list and prompt
            // re-submission — the client never invents ids (spec).
            applySnapshot({
              status: "active",
              answers: {},
              invalidQuestions: state.questions.map((question) => question.question_id),
            });
            return;
          }
          if (code === "QUIZ_ALREADY_SUBMITTED") {
            applySnapshot({
              status: "active",
              error: { kind: "generic", detail: "Bài này đã được nộp trước đó." },
            });
            return;
          }
          if (code === "QUIZ_NOT_FOUND") {
            applySnapshot({ status: "idle", error: { kind: "not-found" } });
            return;
          }
        }
        // Temporary failure → answers kept locally (contract: don't drop).
        applySnapshot({
          status: "active",
          error: {
            kind: "generic",
            detail: error instanceof Error ? error.message : "Không nộp được bài.",
          },
        });
      }
    },

    reset: () => applySnapshot({ ...INITIAL, cacheKey: get().cacheKey }),

    dismissError: () => applySnapshot({ error: null }),

    loadFromCache: async (tabId, readingSessionId) => {
      const key = quizCacheKey(tabId, readingSessionId);
      try {
        const cached = await getSessionStorageAdapter().get<CacheSnapshot>(key);
        if (cached && (cached.status === "active" || cached.status === "submitting" || cached.status === "graded")) {
          set({
            ...INITIAL,
            ...cached,
            status: cached.status === "submitting" ? "active" : cached.status, // resume safe
            cacheKey: key,
          });
          return true;
        }
      } catch {
        // Cache hiccup → fresh quiz state.
      }
      set({ ...INITIAL, cacheKey: key });
      return false;
    },

    openPreview: (questions) =>
      set({ ...INITIAL, cacheKey: get().cacheKey, questions, status: "graded", result: null, previewMode: true }),

    openReviewFromHistory: (detail) => {
      const review = detail.questions
        .filter((q) => q.selected_option !== undefined && q.correct_option !== undefined)
        .map((q) => ({
          question_id: q.question_id,
          selected_option: q.selected_option as number,
          correct_option: q.correct_option as number,
          is_correct: q.is_correct === true,
          explanation: q.explanation ?? "",
        }));
      set({
        ...INITIAL,
        cacheKey: get().cacheKey,
        questions: detail.questions,
        status: "graded",
        result: {
          score: detail.score ?? 0,
          total: detail.total ?? detail.questions.length,
          review,
        },
      });
    },

    /**
     * Owner report 14/12: exiting a preview must return to the history list
     * (idle), NOT close the whole card — and must leave a renderable state
     * (openPreview leaves status "graded" + result null, so only clearing
     * previewMode rendered an empty card). Same discipline as reset():
     * back to INITIAL while preserving the tab cache slot key.
     */
    closePreview: () => set({ ...INITIAL, cacheKey: get().cacheKey }),
  };
});

/**
 * Client-side tab filter (contract §2.5 — GET /quiz has NO tab/page param):
 * rows match when the normalized page_url equals the active page's, OR the
 * non-empty titles match. Items from other pages never leak in.
 */
export function filterHistoryForPage<T extends { page_url: string; page_title: string | null }>(
  items: T[],
  pageUrl: string,
  pageTitle: string | null,
): T[] {
  const normalizeUrl = (url: string): string => {
    try {
      const parsed = new URL(url);
      return `${parsed.origin}${parsed.pathname.replace(/\/$/, "")}`;
    } catch {
      return url;
    }
  };
  const url = normalizeUrl(pageUrl);
  const title = pageTitle?.trim().toLowerCase() ?? "";
  return items.filter((item) => {
    if (normalizeUrl(item.page_url) === url) return true;
    const itemTitle = item.page_title?.trim().toLowerCase() ?? "";
    return title !== "" && itemTitle !== "" && itemTitle === title;
  });
}

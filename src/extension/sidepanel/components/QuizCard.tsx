/**
 * QuizCard (FE-13) — the master Side Panel quiz container.
 *
 * State machine (useQuizStore): idle → generating → active → submitting →
 * graded, with error banners that never leave an infinite spinner and never
 * auto-retry. The whole snapshot persists to the per-tab session cache
 * (`quiz_${tabId}_${readingSessionId}`) on every transition, so an
 * accidental panel close restores in-progress quizzes and quizzes never
 * bleed across tabs (ADR-12 isolation).
 *
 * Surface contract:
 *  - Progress indicator "Câu X/Y" while answering (X = answered count).
 *  - Submitting with unanswered questions flags them (validation highlight)
 *    instead of sending a partial answer set (422 INVALID_ANSWER_SET guard).
 *  - Post-submit: QuizReviewView (score X/Y + grounded explanations) and the
 *    options are permanently disabled (one attempt, QUIZ_ALREADY_SUBMITTED).
 *  - Unsubmitted history previews render read-only with the
 *    "generated but not taken" banner — no retake path exists.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpenCheck, ChevronLeft, ClipboardList, Loader2, Sparkles, X } from "lucide-react";
import { QuizQuestionItem } from "./QuizQuestionItem";
import { QuizReviewView } from "./QuizReviewView";
import { QuizHistoryList } from "./QuizHistoryList";
import { countWords, MIN_QUIZ_WORDS } from "@/shared/types/quiz";
import { useQuizStore } from "@/shared/stores/useQuizStore";
import { useActiveModelStore } from "@/shared/stores/useActiveModelStore";
import { useChatStore } from "@/shared/stores/useChatStore";
import type { QuizDetail } from "@/shared/types/quiz";

export function QuizCard(props: {
  tabId: number;
  readingSessionId: string;
  pageUrl: string;
  pageTitle: string | null;
  /** Extracted article text (null → generation impossible). */
  pageText: string | null;
  /** > 0 → the panel was opened by the in-page completion prompt: generate
   *  once on mount when no cached quiz is restored. */
  generateToken: number;
  onClose: () => void;
}) {
  const { tabId, readingSessionId, pageUrl, pageTitle, pageText, generateToken, onClose } = props;

  // Primitive/stable selectors only (zustand v5 identity discipline).
  const status = useQuizStore((state) => state.status);
  const error = useQuizStore((state) => state.error);
  const quizId = useQuizStore((state) => state.quizId);
  const questions = useQuizStore((state) => state.questions);
  const answers = useQuizStore((state) => state.answers);
  const result = useQuizStore((state) => state.result);
  const invalidQuestions = useQuizStore((state) => state.invalidQuestions);
  const previewMode = useQuizStore((state) => state.previewMode);

  const [historyOpen, setHistoryOpen] = useState(false);
  /** Cache restore + token-generation run exactly once per mount. */
  const initializedRef = useRef(false);
  /** Clicks wait for cache restore — never wiped by a late snapshot. */
  const initPromiseRef = useRef<Promise<void>>(Promise.resolve());
  /** FE-36: the quiz turn recorded for the CURRENT quiz id (dedupe). */
  const recordedQuizRef = useRef<string | null>(null);

  // FE-36: a generated quiz ALSO appears in the chat flow as a CLIENT-SIDE
  // card turn (BE has no append-message API — Spec v2 §4.4). addQuizTurn is
  // idempotent per quiz id; cache-restored quizzes dedupe against the
  // already-recorded turn (or re-add the card after a panel reload, which
  // is the "card hiển thị đúng sau reload" acceptance for the flow).
  useEffect(() => {
    if (status !== "active" || previewMode || !quizId) return;
    if (recordedQuizRef.current === quizId) return;
    recordedQuizRef.current = quizId;
    useChatStore.getState().addQuizTurn(readingSessionId, {
      quizId,
      questionCount: questions.length,
      source: "page",
    });
  }, [status, previewMode, quizId, questions.length, readingSessionId]);

  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    initPromiseRef.current = (async () => {
      const restored = await useQuizStore.getState().loadFromCache(tabId, readingSessionId);
      if (!restored && generateToken > 0 && pageText) {
        await useQuizStore.getState().generate({
          pageUrl,
          pageTitle,
          pageText,
          // F-MODEL-2: quiz follows the ModelSelector choice, like chat.
          modelSelection: {
            provider: useActiveModelStore.getState().provider,
            model: useActiveModelStore.getState().model,
          },
        });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only contract
  }, []);

  const handleGenerate = useCallback(async () => {
    await initPromiseRef.current; // the cache snapshot must win the race
    if (!pageText) return;
    await useQuizStore.getState().generate({
      pageUrl,
      pageTitle,
      pageText,
      modelSelection: {
        provider: useActiveModelStore.getState().provider,
        model: useActiveModelStore.getState().model,
      },
    });
  }, [pageUrl, pageTitle, pageText]);

  const handleSubmit = useCallback(() => {
    void useQuizStore.getState().submit();
  }, []);

  const handleReset = useCallback(() => {
    useQuizStore.getState().reset();
  }, []);

  const openPreview = useCallback((detail: QuizDetail) => {
    useQuizStore.getState().openPreview(detail.questions);
  }, []);

  /** Owner report 14/12: submitted history rows open the full marked review. */
  const openReview = useCallback((detail: QuizDetail) => {
    useQuizStore.getState().openReviewFromHistory(detail);
  }, []);

  const answeredCount = questions.filter((q) => answers[String(q.question_id)] !== undefined).length;
  const invalidSet = new Set(invalidQuestions);

  return (
    <section
      data-rh-quiz-card=""
      data-status={status}
      aria-label="Bài kiểm tra độ hiểu bài"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto border-b border-border bg-card p-3"
    >
      {/* Header row: title + close */}
      <div className="mb-2 flex items-center gap-2">
        <BookOpenCheck size={14} aria-hidden className="text-primary" />
        <h2 className="flex-1 text-[13px] font-semibold text-foreground">Kiểm tra độ hiểu bài</h2>
        <button
          type="button"
          aria-label="Đóng bài kiểm tra"
          title="Đóng bài kiểm tra"
          onClick={onClose}
          className="rounded-md border border-border p-1 text-muted-foreground hover:bg-accent"
        >
          <X size={12} aria-hidden />
        </button>
      </div>

      {/* Error banners — dismissible, never auto-retrying */}
      {error && (
        <div
          data-rh-quiz-error={error.kind}
          role="alert"
          className="mb-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-[12px] text-foreground"
        >
          {error.kind === "too-short" &&
            "Bài viết quá ngắn để tạo bài kiểm tra có ý nghĩa. Hãy thử một bài viết dài hơn."}
          {error.kind === "unrepresentative" &&
            "Nội dung trang không đủ đại diện để tạo bài kiểm tra. Hãy thử đọc thêm hoặc chọn trang khác."}
          {error.kind === "not-found" &&
            "Bài kiểm tra không còn khả dụng (có thể đã hết hạn ở chế độ riêng tư)."}
          {error.kind === "generic" && (error.detail ?? "Đã xảy ra lỗi. Vui lòng thử lại.")}
        </div>
      )}

      {/* Read-only preview banner (unsubmitted history items — no retake) */}
      {previewMode && (
        <div
          data-rh-quiz-preview-banner=""
          className="mb-2 rounded-md border border-border bg-muted p-2 text-[12px] text-muted-foreground"
        >
          Bài này đã được tạo nhưng chưa được làm — xem trước ở chế độ chỉ đọc. Để làm bài mới, tạo
          bài kiểm tra cho trang hiện tại.
        </div>
      )}

      {status === "generating" && (
        <div
          data-rh-quiz-generating=""
          aria-busy="true"
          className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-muted-foreground"
        >
          <Loader2 size={20} aria-hidden className="animate-spin" />
          <p className="text-[12px]">Đang tạo câu hỏi từ nội dung bài viết…</p>
        </div>
      )}

      {status === "idle" && !previewMode && (
        <div data-rh-quiz-idle="" className="flex flex-col gap-3">
          <p className="text-[12px] text-muted-foreground">
            Tạo 3–5 câu hỏi trắc nghiệm từ bài viết đang đọc để kiểm tra mức độ hiểu bài. Mỗi bài chỉ
            được làm một lần.
          </p>
          {!pageText && (
            <p className="text-[12px] text-amber-600">
              Chưa có nội dung bài viết để tạo câu hỏi trên trang này.
            </p>
          )}
          <button
            type="button"
            data-rh-quiz-generate=""
            onClick={() => void handleGenerate()}
            disabled={!pageText || (error?.kind === "unrepresentative" && error.pageUrl === pageUrl)}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-[12px] font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Sparkles size={13} aria-hidden /> Tạo bài kiểm tra
          </button>

          <button
            type="button"
            data-rh-quiz-history-toggle=""
            onClick={() => setHistoryOpen((open) => !open)}
            className="inline-flex items-center gap-1.5 self-start rounded-md px-1 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
            aria-expanded={historyOpen}
          >
            <ClipboardList size={12} aria-hidden />
            {historyOpen ? "Ẩn lịch sử" : "Xem lịch sử bài kiểm tra"}
          </button>
          {historyOpen && pageUrl && (
            <QuizHistoryList
              pageUrl={pageUrl}
              pageTitle={pageTitle}
              onPreview={openPreview}
              onReview={openReview}
            />
          )}
        </div>
      )}

      {(status === "active" || status === "submitting") && !previewMode && (
        <div data-rh-quiz-active="" className="flex flex-col gap-3">
          {/* Progress: "Câu X/Y" (X = answered) */}
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <span data-rh-quiz-progress="">
              Câu {answeredCount}/{questions.length}
            </span>
            <div
              aria-hidden
              className="h-1 flex-1 overflow-hidden rounded-full bg-muted"
            >
              <div
                className="h-full rounded-full bg-primary transition-[width]"
                style={{
                  width: questions.length > 0 ? `${(answeredCount / questions.length) * 100}%` : "0%",
                }}
              />
            </div>
          </div>

          {invalidQuestions.length > 0 && (
            <p role="alert" className="text-[11px] text-amber-600">
              Bạn còn {invalidQuestions.length} câu chưa trả lời (được đánh dấu bên dưới).
            </p>
          )}

          {questions.map((question, index) => (
            <QuizQuestionItem
              key={question.question_id}
              question={question}
              index={index}
              total={questions.length}
              selected={answers[String(question.question_id)]}
              invalid={invalidSet.has(question.question_id)}
              onSelect={(optionIndex) =>
                useQuizStore.getState().selectAnswer(question.question_id, optionIndex)
              }
            />
          ))}

          <div className="sticky bottom-0 flex gap-2 bg-card pb-1 pt-2">
            <button
              type="button"
              data-rh-quiz-submit=""
              onClick={handleSubmit}
              disabled={status === "submitting" || questions.length === 0}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-[12px] font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {status === "submitting" ? (
                <>
                  <Loader2 size={13} aria-hidden className="animate-spin" /> Đang nộp bài…
                </>
              ) : (
                "Nộp bài"
              )}
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="rounded-lg border border-border px-3 py-2 text-[12px] text-muted-foreground hover:bg-accent"
            >
              Hủy
            </button>
          </div>
        </div>
      )}

      {status === "graded" && !previewMode && result && (
        <div data-rh-quiz-graded="" className="flex flex-col gap-3">
          <QuizReviewView
            score={result.score}
            total={result.total}
            review={result.review}
            questions={questions}
          />
          <div className="flex gap-2">
            <button
              type="button"
              data-rh-quiz-again=""
              onClick={handleReset}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 text-[12px] font-medium text-foreground hover:bg-accent"
            >
              <Sparkles size={13} aria-hidden /> Tạo bài kiểm tra mới
            </button>
            <button
              type="button"
              data-rh-quiz-exit=""
              onClick={() => {
                // Owner report 14/12: exiting a finished quiz returns to the
                // HISTORY LIST (still inside the quiz section), not the chat.
                handleReset();
                setHistoryOpen(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 text-[12px] text-muted-foreground hover:bg-accent"
            >
              <ChevronLeft size={13} aria-hidden /> Về lịch sử
            </button>
          </div>
        </div>
      )}

      {previewMode && (
        <div data-rh-quiz-preview="" className="flex flex-col gap-3">
          {questions.map((question, index) => (
            <QuizQuestionItem
              key={question.question_id}
              question={question}
              index={index}
              total={questions.length}
              selected={undefined}
              // No review + no onSelect → every option disabled (read-only).
            />
          ))}
          <button
            type="button"
            onClick={() => {
              // Owner report 14/12: "Quay lại" returns to the history list
              // (closePreview restores idle) — the card stays open; only the
              // header X closes the section to the chat.
              useQuizStore.getState().closePreview();
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 text-[12px] text-muted-foreground hover:bg-accent"
          >
            <ChevronLeft size={13} aria-hidden /> Quay lại
          </button>
        </div>
      )}

      {/* Eligibility footnote while answering (context for the 300-word gate) */}
      {status === "idle" && pageText && countWords(pageText) < MIN_QUIZ_WORDS && (
        <p className="text-[10px] text-muted-foreground">
          Bài viết hiện khoảng {countWords(pageText)} từ — cần tối thiểu {MIN_QUIZ_WORDS} từ.
        </p>
      )}
    </section>
  );
}

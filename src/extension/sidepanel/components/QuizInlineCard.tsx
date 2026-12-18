/**
 * QuizInlineCard (FE-36, Spec v2 §4.4) — the CLIENT-SIDE quiz card rendered
 * as a chat-flow turn.
 *
 * BE has NO append-message API — "quiz saved as a chat message" is a
 * client-side render: the turn only references `quiz_id`, and THIS card
 * fetches the authoritative data from `GET /quiz/{quiz_id}` (quiz history)
 * on mount, so the card displays correct data after a reload (acceptance).
 *
 * Grading is once-only (`POST /quiz/{id}/submit`; the FE normally prevents
 * duplicates and `400 QUIZ_ALREADY_SUBMITTED` re-syncs to the submitted
 * view). Privacy-Mode quizzes live in Redis ~30 min — after the TTL the
 * detail fetch 404s and the card shows "This quiz is no longer available".
 */
import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, ListChecks, Loader2 } from "lucide-react";
import { ApiError, api } from "@/shared/services/apiClient";
import { translate } from "@/shared/i18n";
import { stripCitationMarkers } from "@/shared/utils/citationMarkers";
import type {
  QuizAnswers,
  QuizDetail,
  QuizQuestion,
  QuizSubmitResponse,
} from "@/shared/types/quiz";

type DetailOutcome =
  | { kind: "loading" }
  | { kind: "ready"; detail: QuizDetail }
  | { kind: "not-found" }
  | { kind: "error"; detail: string };

export function QuizInlineCard(props: { quizId: string; questionCount: number }) {
  const { quizId, questionCount } = props;
  const [outcome, setOutcome] = useState<DetailOutcome>({ kind: "loading" });
  const [answers, setAnswers] = useState<QuizAnswers>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [review, setReview] = useState<QuizSubmitResponse | null>(null);
  /** Bumped to re-fetch the detail (QUIZ_ALREADY_SUBMITTED resync). */
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await api<QuizDetail>(`/quiz/${quizId}`);
        if (!cancelled) setOutcome({ kind: "ready", detail: data });
      } catch (error) {
        if (cancelled) return;
        if (error instanceof ApiError && error.body?.code === "QUIZ_NOT_FOUND") {
          setOutcome({ kind: "not-found" });
        } else {
          setOutcome({
            kind: "error",
            detail: error instanceof Error ? error.message : String(error),
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [quizId, reloadToken]);

  const questions = outcome.kind === "ready" ? outcome.detail.questions : [];
  const answeredCount = Object.keys(answers).length;
  const allAnswered = questions.length > 0 && answeredCount === questions.length;

  const submit = useCallback(async () => {
    if (submitting || !allAnswered) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const data = await api<QuizSubmitResponse>(`/quiz/${quizId}/submit`, {
        method: "POST",
        json: { answers },
      });
      setReview(data);
    } catch (error) {
      if (error instanceof ApiError && error.body?.code === "QUIZ_ALREADY_SUBMITTED") {
        // Re-sync to the authoritative submitted state (grade is once-only).
        setAnswers({});
        setReview(null);
        setReloadToken((token) => token + 1);
      } else {
        setSubmitError(
          error instanceof ApiError
            ? error.body?.detail ?? error.message
            : error instanceof Error
              ? error.message
              : String(error),
        );
      }
    } finally {
      setSubmitting(false);
    }
  }, [allAnswered, answers, quizId, submitting]);

  return (
    <div
      data-rh-quiz-card=""
      className="w-full max-w-full rounded-xl border border-border bg-card p-3"
    >
      {/* Header — the turn is the card; the quiz title carries the badge row. */}
      <div className="mb-2 flex items-center gap-2 text-[12px] font-semibold text-foreground">
        <ListChecks size={14} aria-hidden className="text-primary" />
        <span data-rh-quiz-card-title="">
          {translate("extension.chat.quizCard.title", { defaultValue: "Bài kiểm tra hiểu bài" })}
        </span>
        <span className="ml-auto text-[10px] font-normal text-muted-foreground">
          {translate("extension.chat.quizCard.questionCount", {
            count: questionCount,
            defaultValue: "{{count}} câu hỏi",
          })}
        </span>
      </div>

      {outcome.kind === "loading" && (
        <div data-rh-quiz-card-loading="" className="flex items-center gap-2 py-3 text-[12px] text-muted-foreground">
          <Loader2 size={14} className="animate-spin" aria-hidden />
          {translate("extension.chat.quizCard.loading", { defaultValue: "Đang tải bài kiểm tra…" })}
        </div>
      )}

      {outcome.kind === "not-found" && (
        <div data-rh-quiz-card-unavailable="" data-testid="unavailable" role="alert" className="flex items-start gap-2 py-2 text-[12px] text-muted-foreground">
          <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0 text-amber-600" />
          {translate("extension.chat.quizCard.notAvailable", {
            defaultValue: "Bài kiểm tra này không còn khả dụng.",
          })}
        </div>
      )}

      {outcome.kind === "error" && (
        <div role="alert" className="py-2 text-[12px] text-destructive">
          {translate("extension.chat.quizCard.loadError", { defaultValue: "Không tải được bài kiểm tra." })}{" "}
          <span className="text-muted-foreground">{outcome.detail}</span>
        </div>
      )}

      {outcome.kind === "ready" && outcome.detail.is_submitted && !review && (
        <div
          data-rh-quiz-card-submitted=""
          data-testid="submitted"
          className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-2.5 py-2 text-[12px]"
        >
          <CheckCircle2 size={14} aria-hidden className="text-green-700" />
          {translate("extension.chat.quizCard.submitted", {
            score: outcome.detail.score ?? 0,
            total: outcome.detail.total ?? questionCount,
            defaultValue: "Đã nộp — {{score}}/{{total}} đúng. Chấm một lần duy nhất.",
          })}
        </div>
      )}

      {outcome.kind === "ready" && !outcome.detail.is_submitted && !review && (
        <>
          <ol className="flex flex-col gap-3">
            {questions.map((question, index) => (
              <QuizInlineQuestion
                key={question.question_id}
                index={index}
                question={question}
                selected={answers[String(question.question_id)]}
                onSelect={(optionIndex) =>
                  setAnswers((prev) => ({ ...prev, [String(question.question_id)]: optionIndex }))
                }
              />
            ))}
          </ol>
          {submitError && (
            <div role="alert" className="mt-2 text-[12px] text-destructive">
              {submitError}
            </div>
          )}
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              data-rh-quiz-card-submit=""
              onClick={() => void submit()}
              disabled={!allAnswered || submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-[12px] font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting && <Loader2 size={13} className="animate-spin" aria-hidden />}
              {translate("extension.chat.quizCard.submit", { defaultValue: "Nộp bài" })}
            </button>
            <span className="text-[11px] text-muted-foreground">
              {translate("extension.chat.quizCard.progress", {
                answered: answeredCount,
                total: questions.length,
                defaultValue: "{{answered}}/{{total}} đã chọn",
              })}
            </span>
          </div>
        </>
      )}

      {/* Fresh review right after submit (authoritative, from the submit
          response — `GET /quiz/{id}` does not carry per-question review). */}
      {review && (
        <div data-rh-quiz-card-review="" data-testid="review" className="flex flex-col gap-2">
          <div className="flex items-center gap-2 text-[12px] font-medium">
            <CheckCircle2 size={14} aria-hidden className="text-green-700" />
            {translate("extension.chat.quizCard.reviewScore", {
              score: review.score,
              total: review.total,
              defaultValue: "Kết quả: {{score}}/{{total}} đúng",
            })}
          </div>
          <ol className="flex flex-col gap-1.5">
            {review.review.map((item) => (
              <li key={item.question_id} className="flex items-start gap-1.5 text-[12px]">
                {item.is_correct ? (
                  <CheckCircle2 size={13} aria-hidden className="mt-0.5 shrink-0 text-green-700" />
                ) : (
                  <AlertCircle size={13} aria-hidden className="mt-0.5 shrink-0 text-destructive" />
                )}
                <span>
                  {translate("extension.chat.quizCard.reviewItem", {
                    index: review.review.indexOf(item) + 1,
                    defaultValue: "Câu {{index}}",
                  })}
                  {item.explanation ? ` — ${stripCitationMarkers(item.explanation)}` : ""}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

function QuizInlineQuestion(props: {
  index: number;
  question: QuizQuestion;
  selected: number | undefined;
  onSelect: (optionIndex: number) => void;
}) {
  const { index, question, selected, onSelect } = props;
  return (
    <li data-rh-quiz-card-question="" className="flex flex-col gap-1.5">
      <span className="text-[12px] font-medium text-foreground">
        {translate("extension.chat.quizCard.questionLabel", {
          index: index + 1,
          defaultValue: "Câu {{index}}",
        })}
        . {question.question_text}
      </span>
      <div className="flex flex-col gap-1" role="radiogroup" aria-label={question.question_text}>
        {question.options.map((option, optionIndex) => {
          const isSelected = selected === optionIndex;
          return (
            <button
              key={optionIndex}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => onSelect(optionIndex)}
              className={
                "rounded-lg border px-2.5 py-1.5 text-left text-[12px] transition-colors " +
                (isSelected
                  ? "border-primary bg-primary/10 text-foreground"
                  : "border-border hover:bg-muted/50")
              }
            >
              {option}
            </button>
          );
        })}
      </div>
    </li>
  );
}

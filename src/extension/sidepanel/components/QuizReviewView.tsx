/**
 * QuizReviewView (FE-13) — post-submission score ("4/5"), color-coded
 * review and grounded explanations. Score is the correct COUNT (contract
 * §2.5), rendered as X/Y — never silently converted to a percentage.
 */
import { CheckCircle2, XCircle } from "lucide-react";
import type { QuizQuestion, QuizSubmitResponse } from "@/shared/types/quiz";
import { QuizQuestionItem } from "./QuizQuestionItem";
import { useTranslation } from "@/shared/i18n";

export function QuizReviewView(props: {
  score: number;
  total: number;
  review: QuizSubmitResponse["review"];
  questions: QuizQuestion[];
}) {
  const { score, total, review, questions } = props;
  const { t } = useTranslation();
  const reviewById = new Map(review.map((item) => [item.question_id, item]));

  return (
    <div data-rh-quiz-review="" className="flex flex-col gap-3">
      <div
        data-rh-quiz-score=""
        className="rounded-lg border border-border bg-card p-3 text-center"
      >
        <div className="text-2xl font-semibold text-foreground">
          {score}/{total}
        </div>
        <div className="text-[11px] text-muted-foreground">
          {t("sidepanel.quiz.reviewScore", { score, total, percent: total > 0 ? Math.round((score / total) * 100) : 0 })}
        </div>
      </div>

      {questions.map((question, index) => {
        const item = reviewById.get(question.question_id);
        if (!item) return null;
        return (
          <div key={question.question_id} className="flex flex-col gap-1">
            <div
              className={
                "inline-flex items-center gap-1 self-start rounded-full px-2 py-0.5 text-[10px] " +
                (item.is_correct
                  ? "bg-emerald-500/15 text-emerald-700"
                  : "bg-red-500/15 text-red-700")
              }
            >
              {item.is_correct ? (
                <>
                  <CheckCircle2 size={11} aria-hidden /> {t("sidepanel.quiz.correctShort")}
                </>
              ) : (
                <>
                  <XCircle size={11} aria-hidden /> Sai
                </>
              )}
            </div>
            <QuizReviewItemRow
              question={question}
              index={index}
              total={questions.length}
              item={item}
            />
          </div>
        );
      })}
    </div>
  );
}

function QuizReviewItemRow(props: {
  question: QuizQuestion;
  index: number;
  total: number;
  item: QuizSubmitResponse["review"][number];
}) {
  return (
    <QuizQuestionItem
      question={props.question}
      index={props.index}
      total={props.total}
      selected={props.item.selected_option}
      review={props.item}
    />
  );
}

/**
 * QuizQuestionItem (FE-13) — one multiple-choice question with 4 radio
 * options. Options lock DISABLED after submission (accidental re-submission
 * guard) and flagged questions (skipped/invalid) render a validation
 * highlight. Color is never the only signal — icon + text accompany state.
 */
import { AlertCircle, CheckCircle2, XCircle } from "lucide-react";
import type { QuizQuestion, QuizReviewItem } from "@/shared/types/quiz";
import { useTranslation } from "@/shared/i18n";

export function QuizQuestionItem(props: {
  question: QuizQuestion;
  index: number;
  total: number;
  selected: number | undefined;
  /** Set only after grading (from the submit review). */
  review?: QuizReviewItem;
  /** Validation flag — unanswered/invalid (pre-submit). */
  invalid?: boolean;
  onSelect?: (optionIndex: number) => void;
}) {
  const { question, index, total, selected, review, invalid, onSelect } = props;
  const { t } = useTranslation();
  const graded = review !== undefined;
  const disabled = graded || !onSelect;

  return (
    <fieldset
      data-rh-quiz-question=""
      data-invalid={invalid || undefined}
      className={
        "rounded-lg border p-3 " +
        (invalid ? "border-amber-500/60 bg-amber-500/5" : "border-border")
      }
    >
      <legend className="px-1 text-[11px] font-medium text-muted-foreground">
        {t("sidepanel.quiz.questionOf", { index: index + 1, total })}
        {invalid && (
          <span className="ml-1 inline-flex items-center gap-0.5 text-amber-600">
            <AlertCircle size={10} aria-hidden /> {t("sidepanel.quiz.notAnswered")}
          </span>
        )}
      </legend>

      <p className="mb-2 text-[13px] text-foreground">{question.question_text}</p>

      <div className="flex flex-col gap-1.5">
        {question.options.map((option, optionIndex) => {
          const isSelected = selected === optionIndex;
          const isCorrectOption = graded && review!.correct_option === optionIndex;
          const isWrongPick = graded && review!.selected_option === optionIndex && !review!.is_correct;

          return (
            <label
              key={optionIndex}
              data-rh-quiz-option=""
              data-state={
                isCorrectOption ? "correct" : isWrongPick ? "wrong" : isSelected ? "selected" : undefined
              }
              className={
                "flex items-center gap-2 rounded-md border px-2 py-1.5 text-[12px] " +
                (isCorrectOption
                  ? "border-emerald-500/60 bg-emerald-500/10 text-foreground" // green: correct
                  : isWrongPick
                    ? "border-red-500/60 bg-red-500/10 text-foreground" // red: incorrect pick
                    : isSelected
                      ? "border-primary/60 bg-primary/10"
                      : "border-border") +
                (disabled ? " cursor-not-allowed opacity-80" : " cursor-pointer hover:bg-accent")
              }
            >
              <input
                type="radio"
                name={`quiz-q-${question.question_id}`}
                checked={isSelected}
                disabled={disabled}
                onChange={() => onSelect?.(optionIndex)}
                className="accent-[hsl(var(--rh-primary))]"
              />
              <span className="flex-1">{option}</span>
              {isCorrectOption && <CheckCircle2 size={13} aria-label={t("sidepanel.quiz.correctAnswer")} className="text-emerald-600" />}
              {isWrongPick && <XCircle size={13} aria-label={t("sidepanel.quiz.wrongPick")} className="text-red-600" />}
            </label>
          );
        })}
      </div>

      {graded && (
        <p
          data-rh-quiz-explanation=""
          className="mt-2 rounded-md bg-muted p-2 text-[11px] text-muted-foreground"
        >
          {review!.explanation}
        </p>
      )}
    </fieldset>
  );
}

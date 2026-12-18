/**
 * FeedbackReportPopover (FE-14) — modal opened by Thumbs Down: 4 canonical
 * reason chips + optional comment (≤ 4000 chars). ONLY canonical enum
 * values are ever selectable — a `422 VALIDATION_ERROR` resets the chip
 * selection and shows an inline validation message (spec edge case).
 */
import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { useTranslation } from "@/shared/i18n";
import {
  AI_FEEDBACK_COMMENT_MAX,
  AI_FEEDBACK_REASONS,
  AI_FEEDBACK_REASON_LABELS,
  type AIFeedbackReason,
} from "@/shared/types/feedback";

export function FeedbackReportPopover(props: {
  selected: AIFeedbackReason | null;
  comment: string;
  validationMessage: string | null;
  submitting: boolean;
  onSelect: (reason: AIFeedbackReason) => void;
  onCommentChange: (comment: string) => void;
  onSubmit: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const {
    selected,
    comment,
    validationMessage,
    submitting,
    onSelect,
    onCommentChange,
    onSubmit,
    onClose,
  } = props;
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  return (
    <div
      data-rh-feedback-popover=""
      role="dialog"
      aria-label={t("sidepanel.feedback.reportLabel")}
      className="mt-1 w-full rounded-lg border border-border bg-card p-2 shadow-md"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="mb-1.5 flex items-center gap-2">
        <span className="flex-1 text-[11px] font-medium text-foreground">
          {t("sidepanel.feedback.reportTitle")}
        </span>
        <button
          type="button"
          aria-label={t("sidepanel.feedback.reportClose")}
          onClick={onClose}
          className="rounded p-0.5 text-muted-foreground hover:bg-accent"
        >
          <X size={11} aria-hidden />
        </button>
      </div>

      <div className="flex flex-wrap gap-1" data-rh-feedback-reasons="">
        {AI_FEEDBACK_REASONS.map((reason) => {
          const active = selected === reason;
          return (
            <button
              key={reason}
              type="button"
              data-rh-feedback-reason={reason}
              aria-pressed={active}
              onClick={() => onSelect(reason)}
              className={
                "rounded-full border px-2 py-0.5 text-left text-[10px] " +
                (active
                  ? "border-primary bg-primary/10 font-medium text-foreground"
                  : "border-border text-muted-foreground hover:bg-accent")
              }
            >
              {AI_FEEDBACK_REASON_LABELS[reason]}
            </button>
          );
        })}
      </div>

      <textarea
        data-rh-feedback-comment=""
        value={comment}
        maxLength={AI_FEEDBACK_COMMENT_MAX}
        onChange={(event) => onCommentChange(event.target.value)}
        placeholder={t("sidepanel.feedback.commentPlaceholder")}
        rows={2}
        aria-label={t("sidepanel.feedback.commentLabel")}
        className="mt-1.5 w-full resize-y rounded-md border border-border bg-background p-1.5 text-[11px] text-foreground placeholder:text-muted-foreground"
      />
      <div className="text-right text-[9px] text-muted-foreground">
        {comment.length}/{AI_FEEDBACK_COMMENT_MAX}
      </div>

      {validationMessage && (
        <p role="alert" data-rh-feedback-validation="" className="text-[10px] text-red-600">
          {validationMessage}
        </p>
      )}

      <div className="mt-1 flex justify-end gap-1.5">
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-border px-2 py-1 text-[10px] text-muted-foreground hover:bg-accent"
        >
          {t("sidepanel.feedback.close")}
        </button>
        <button
          type="button"
          data-rh-feedback-submit=""
          onClick={onSubmit}
          disabled={submitting}
          className="rounded-md bg-primary px-2.5 py-1 text-[10px] font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          {submitting ? t("sidepanel.feedback.sending") : t("sidepanel.feedback.reportSubmit")}
        </button>
      </div>
    </div>
  );
}

/**
 * FeedbackWidget (FE-14) — Thumbs Up/Down + accuracy reporting per AI turn.
 *
 * Behavioral contract (tasks.md FE-14 + backend-contract.md):
 *  - **Optimistic UI**: the icon colors instantly; the POST races the paint.
 *  - **Debounce (rapid multi-click)**: toggling thumbs 5×/s produces exactly
 *    ONE trailing API call with the FINAL rating (upsert semantics make the
 *    last write the record).
 *  - **Rating-only submission is valid**: `report_reason`/`comment` are
 *    omitted from the payload unless the popover provided them.
 *  - **Thumbs Down** opens the reason popover AND optimistically submits the
 *    unhelpful rating — closing the popover keeps a valid rating-only
 *    submission; popover submit upgrades it (upsert).
 *  - **Offline (ADR-07)**: the widget shows "Đánh giá sẽ đồng bộ khi bạn
 *    trực tuyến lại" and does NOT queue anything — feedback is not part of
 *    /sync/push; on reconnect the user re-taps MANUALLY (FR-ERR-04: no
 *    auto-replay).
 *  - **429 RATE_LIMIT_EXCEEDED**: disable with a countdown (Retry-After),
 *    re-enable automatically when it reaches zero.
 *  - **422 VALIDATION_ERROR**: reset the chip selection to the canonical
 *    list + inline validation message.
 *  - **404 MESSAGE_NOT_FOUND**: the message is gone → hide the widget.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ThumbsDown, ThumbsUp, TriangleAlert } from "lucide-react";
import { api, ApiError } from "@/shared/services/apiClient";
import {
  AI_FEEDBACK_COMMENT_MAX,
  type AIFeedbackRating,
  type AIFeedbackReason,
  type AIFeedbackRequest,
} from "@/shared/types/feedback";
import { FeedbackReportPopover } from "./FeedbackReportPopover";
import { translate, useTranslation } from "@/shared/i18n";

/** Trailing debounce window — rapid multi-clicks collapse into one call. */
export const FEEDBACK_DEBOUNCE_MS = 600;

interface FeedbackNotice {
  kind: "offline" | "error" | "validation";
  text: string;
}

export function FeedbackWidget(props: {
  messageId: string;
  /** Trailing debounce window; tests shrink it (default FEEDBACK_DEBOUNCE_MS). */
  debounceMs?: number;
}) {
  const { messageId, debounceMs = FEEDBACK_DEBOUNCE_MS } = props;
  const { t } = useTranslation();

  const [rating, setRating] = useState<AIFeedbackRating | null>(null);
  const [reason, setReason] = useState<AIFeedbackReason | null>(null);
  const [comment, setComment] = useState("");
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<FeedbackNotice | null>(null);
  const [hidden, setHidden] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  /** Latest desired payload — the trailing debounce sends THIS. */
  const pendingRef = useRef<{
    rating: AIFeedbackRating;
    reason: AIFeedbackReason | null;
    comment: string;
  } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  // 429 countdown — disables the widget, re-enables automatically at zero.
  useEffect(() => {
    if (cooldown <= 0) return;
    const interval = setInterval(() => {
      setCooldown((seconds) => (seconds <= 1 ? 0 : seconds - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [cooldown]);

  const submitNow = useCallback(async (): Promise<void> => {
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;

    // ADR-07: feedback NEVER enters the outbox — offline shows the notice
    // and the user re-taps manually after reconnecting (FR-ERR-04).
    if (!navigator.onLine) {
      setNotice({
        kind: "offline",
        text: translate("sidepanel.feedback.offline"),
      });
      return;
    }

    setSubmitting(true);
    try {
      const payload: AIFeedbackRequest = {
        message_id: messageId,
        rating: pending.rating,
        ...(pending.reason !== null ? { report_reason: pending.reason } : {}),
        ...(pending.comment.trim() !== "" ? { comment: pending.comment.trim().slice(0, AI_FEEDBACK_COMMENT_MAX) } : {}),
      };
      await api("/ai/feedback", { method: "POST", json: payload });
      setNotice(null);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 404 && error.code === "MESSAGE_NOT_FOUND") {
          setHidden(true); // message gone → the widget cannot work
          return;
        }
        if (error.status === 422 && error.code === "VALIDATION_ERROR") {
          setReason(null); // reset chips to the canonical list
          setNotice({
            kind: "validation",
            text: error.field
              ? translate("sidepanel.feedback.invalidField", { field: error.field })
              : translate("sidepanel.feedback.invalid"),
          });
          return;
        }
        if (error.status === 429 && error.code === "RATE_LIMIT_EXCEEDED") {
          setCooldown(Math.max(1, Math.ceil(error.retryAfter ?? 30)));
          setNotice({ kind: "error", text: translate("sidepanel.feedback.rateLimited") });
          return;
        }
      }
      // Generic failure: keep the optimistic local rating, never auto-retry.
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? translate("sidepanel.feedback.sendFailedDetail", { detail: error.message })
            : translate("sidepanel.feedback.sendFailed"),
      });
    } finally {
      setSubmitting(false);
    }
  }, [messageId]);

  /** Trailing debounce: only the LATEST payload survives rapid re-clicks. */
  const schedule = useCallback(
    (payload: { rating: AIFeedbackRating; reason: AIFeedbackReason | null; comment: string }) => {
      pendingRef.current = payload;
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => void submitNow(), debounceMs);
    },
    [debounceMs, submitNow],
  );

  const handleThumb = useCallback(
    (next: AIFeedbackRating) => {
      if (cooldown > 0 || hidden) return;
      if (next === "unhelpful") {
        // Optimistic unhelpful + open the popover; the debounced call keeps
        // a valid rating-only submission even if the popover is dismissed.
        const alreadyUnhelpful = rating === "unhelpful";
        setRating("unhelpful");
        setPopoverOpen(true);
        if (!alreadyUnhelpful) schedule({ rating: next, reason, comment });
        return;
      }
      // Thumbs Up: instantly helpful; re-clicking it atomically moves the
      // rating from unhelpful → helpful and dismisses reporting details.
      setPopoverOpen(false);
      if (rating === "helpful") return; // same rating — no duplicate write
      setRating("helpful");
      setNotice(null);
      schedule({ rating: "helpful", reason: null, comment: "" });
    },
    [cooldown, hidden, rating, reason, comment, schedule],
  );

  const handlePopoverSubmit = useCallback(() => {
    pendingRef.current = { rating: "unhelpful", reason, comment };
    if (timerRef.current) clearTimeout(timerRef.current);
    void submitNow();
  }, [reason, comment, submitNow]);

  if (hidden) return null;

  const disabledByCooldown = cooldown > 0;

  return (
    <div data-rh-feedback="" className="flex flex-col gap-1">
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label={t("sidepanel.feedback.helpful")}
          aria-pressed={rating === "helpful"}
          data-rh-feedback-up=""
          data-active={rating === "helpful" || undefined}
          disabled={disabledByCooldown}
          onClick={() => handleThumb("helpful")}
          className={
            "rounded-md border p-1 disabled:cursor-not-allowed disabled:opacity-40 " +
            (rating === "helpful"
              ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-600"
              : "border-border text-muted-foreground hover:bg-accent")
          }
        >
          <ThumbsUp size={12} aria-hidden />
        </button>
        <button
          type="button"
          aria-label={t("sidepanel.feedback.notHelpfulLabel")}
          aria-pressed={rating === "unhelpful"}
          data-rh-feedback-down=""
          data-active={rating === "unhelpful" || undefined}
          disabled={disabledByCooldown}
          onClick={() => handleThumb("unhelpful")}
          className={
            "rounded-md border p-1 disabled:cursor-not-allowed disabled:opacity-40 " +
            (rating === "unhelpful"
              ? "border-red-500/60 bg-red-500/10 text-red-600"
              : "border-border text-muted-foreground hover:bg-accent")
          }
        >
          <ThumbsDown size={12} aria-hidden />
        </button>
        {disabledByCooldown && (
          <span data-rh-feedback-cooldown="" className="text-[10px] text-muted-foreground">
            {t("sidepanel.feedback.cooldown", { seconds: cooldown })}
          </span>
        )}
        {submitting && (
          <span data-rh-feedback-submitting="" className="text-[10px] text-muted-foreground">
            {t("sidepanel.feedback.sending")}
          </span>
        )}
      </div>

      {notice && (
        <p
          role="status"
          data-rh-feedback-notice={notice.kind}
          className={
            "inline-flex max-w-full items-center gap-1 text-[10px] " +
            (notice.kind === "offline"
              ? "text-amber-600"
              : notice.kind === "validation"
                ? "text-red-600"
                : "text-muted-foreground")
          }
        >
          {notice.kind === "error" && <TriangleAlert size={10} aria-hidden />}
          {notice.text}
        </p>
      )}

      {popoverOpen && (
        <FeedbackReportPopover
          selected={reason}
          comment={comment}
          validationMessage={notice?.kind === "validation" ? notice.text : null}
          submitting={submitting}
          onSelect={(next) => {
            setReason(next);
            setNotice(null);
          }}
          onCommentChange={(next) => setComment(next)}
          onSubmit={handlePopoverSubmit}
          onClose={() => setPopoverOpen(false)}
        />
      )}
    </div>
  );
}

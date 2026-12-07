import { translate as t, useInterfaceLanguage } from "@/shared/i18n";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Flag, ThumbsDown, ThumbsUp } from "lucide-react";
import { api } from "@/shared/services/apiClient";
import { Button } from "./ui/button";
import { ConfirmDialog } from "./ui/dialog";
import { ErrorNotice } from "./ErrorNotice";
interface FeedbackProps {
  messageId: string;
}
export function Feedback({ messageId }: FeedbackProps) {
  useInterfaceLanguage();
  const [rating, setRating] = useState<string>();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("inaccurate");
  const [comment, setComment] = useState("");
  const mutation = useMutation({
    mutationFn: (value: {
      rating: "helpful" | "unhelpful";
      report_reason?: string;
      comment?: string;
    }) =>
      api("/ai/feedback", {
        method: "POST",
        json: { message_id: messageId, ...value },
      }),
    onSuccess: (_, value) => {
      setRating(value.rating);
      setOpen(false);
      setComment("");
    },
  });
  return (
    <div className="feedback-actions">
      <Button
        variant="ghost"
        size="small"
        aria-label={t("Phản hồi hữu ích")}
        aria-pressed={rating === "helpful"}
        disabled={mutation.isPending}
        onClick={() => mutation.mutate({ rating: "helpful" })}
      >
        <ThumbsUp size={13} />
      </Button>
      <Button
        variant="ghost"
        size="small"
        aria-label={t("Phản hồi chưa hữu ích")}
        aria-pressed={rating === "unhelpful"}
        disabled={mutation.isPending}
        onClick={() => mutation.mutate({ rating: "unhelpful" })}
      >
        <ThumbsDown size={13} />
      </Button>
      <Button variant="ghost" size="small" onClick={() => setOpen(true)}>
        <Flag size={12} />
        {t("Báo cáo")}
      </Button>
      {rating && (
        <span className="helper" role="status">
          {t("Đã ghi nhận")}
        </span>
      )}
      <ErrorNotice error={mutation.error} />
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t("Giúp ReadHead cải thiện")}
        description={t(
          "Báo cáo này được gửi tới quản trị viên. Tránh đưa thông tin cá nhân vào ghi chú.",
        )}
      >
        <form
          className="form-stack mt-4"
          onSubmit={(event) => {
            event.preventDefault();
            mutation.mutate({
              rating: "unhelpful",
              report_reason: reason,
              ...(comment.trim() ? { comment: comment.trim() } : {}),
            });
          }}
        >
          <label htmlFor="report-reason">{t("Vấn đề gặp phải")}</label>
          <select
            id="report-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          >
            <option value="inaccurate">{t("Thông tin chưa chính xác")}</option>
            <option value="hallucination">
              {t("AI đưa ra nội dung không có căn cứ")}
            </option>
            <option value="harmful">{t("Nội dung có hại")}</option>
            <option value="other">{t("Vấn đề khác")}</option>
          </select>
          <label htmlFor="report-comment">
            {t("Ghi chú thêm (không bắt buộc)")}
          </label>
          <textarea
            id="report-comment"
            rows={3}
            maxLength={4000}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
          />
          <Button disabled={mutation.isPending}>{t("Gửi báo cáo")}</Button>
        </form>
      </ConfirmDialog>
    </div>
  );
}

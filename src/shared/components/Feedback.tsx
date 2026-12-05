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
        aria-label="Phản hồi hữu ích"
        aria-pressed={rating === "helpful"}
        disabled={mutation.isPending}
        onClick={() => mutation.mutate({ rating: "helpful" })}
      >
        <ThumbsUp size={13} />
      </Button>
      <Button
        variant="ghost"
        size="small"
        aria-label="Phản hồi chưa hữu ích"
        aria-pressed={rating === "unhelpful"}
        disabled={mutation.isPending}
        onClick={() => mutation.mutate({ rating: "unhelpful" })}
      >
        <ThumbsDown size={13} />
      </Button>
      <Button variant="ghost" size="small" onClick={() => setOpen(true)}>
        <Flag size={12} />
        Báo cáo
      </Button>
      {rating && (
        <span className="helper" role="status">
          Đã ghi nhận
        </span>
      )}
      <ErrorNotice error={mutation.error} />
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Giúp ReadHead cải thiện"
        description="Báo cáo này được gửi tới quản trị viên. Tránh đưa thông tin cá nhân vào ghi chú."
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
          <label htmlFor="report-reason">Vấn đề gặp phải</label>
          <select
            id="report-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          >
            <option value="inaccurate">Thông tin chưa chính xác</option>
            <option value="hallucination">
              AI đưa ra nội dung không có căn cứ
            </option>
            <option value="harmful">Nội dung có hại</option>
            <option value="other">Vấn đề khác</option>
          </select>
          <label htmlFor="report-comment">Ghi chú thêm (không bắt buộc)</label>
          <textarea
            id="report-comment"
            rows={3}
            maxLength={4000}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
          />
          <Button disabled={mutation.isPending}>Gửi báo cáo</Button>
        </form>
      </ConfirmDialog>
    </div>
  );
}

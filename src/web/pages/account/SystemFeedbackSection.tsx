/**
 * Account page — "Gửi phản hồi hệ thống" (F-FDBK).
 * - Category select + message textarea → POST /users/me/feedback.
 * - Below the form: the user's own recent submissions with their triage
 *   status, so a report never disappears into a void (owner request
 *   2026-12-19: "admin co the xem được" — this is the user-facing half;
 *   the admin half lives at /admin/system-feedback).
 * - `page_url` is filled automatically (location.href) — context admins
 *   need to reproduce a reported issue; the user never edits it.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Badge } from "@/shared/components/ui/badge";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { toast } from "@/shared/components/ui/use-toast";
import { toApiErrorView } from "@/web/lib/errorMessages";
import {
  fetchMySystemFeedback,
  submitSystemFeedback,
} from "@/web/services/webPortalService";
import type { SystemFeedbackCategory, SystemFeedbackStatus } from "@/web/types/admin";

const CATEGORIES: ReadonlyArray<{ value: SystemFeedbackCategory; label: string }> = [
  { value: "bug", label: "Lỗi hệ thống" },
  { value: "suggestion", label: "Gợi ý tính năng" },
  { value: "question", label: "Câu hỏi" },
  { value: "other", label: "Khác" },
];

const STATUS_BADGES: Record<SystemFeedbackStatus, { label: string; variant: "default" | "secondary" | "outline" }> = {
  open: { label: "Chờ xử lý", variant: "outline" },
  read: { label: "Đã đọc", variant: "secondary" },
  resolved: { label: "Đã xử lý", variant: "default" },
};

const timeVi = (iso: string): string =>
  new Date(iso).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" });

export function SystemFeedbackSection(): ReactNode {
  const queryClient = useQueryClient();
  const [category, setCategory] = useState<SystemFeedbackCategory>("bug");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);

  const historyQuery = useQuery({
    queryKey: ["account", "system-feedback"],
    queryFn: () => fetchMySystemFeedback(1),
  });

  const submit = useMutation({
    mutationFn: () =>
      submitSystemFeedback({ category, message, page_url: window.location.href }),
    onSuccess: () => {
      setMessage("");
      setError(null);
      toast({ title: "Đã gửi phản hồi — cảm ơn bạn!" });
      void queryClient.invalidateQueries({ queryKey: ["account", "system-feedback"] });
    },
    onError: (err) => {
      setError(toApiErrorView(err).detail);
    },
  });

  function onSubmit(event: FormEvent): void {
    event.preventDefault();
    if (message.trim().length < 5) {
      setError("Phản hồi cần ít nhất 5 ký tự.");
      return;
    }
    submit.mutate();
  }

  const items = historyQuery.data?.items ?? [];

  return (
    <section
      className="mt-6 rounded-lg border border-border bg-card p-4"
      aria-label="Gửi phản hồi hệ thống"
      data-rh-system-feedback
    >
      <h2 className="text-sm font-semibold text-foreground">Gửi phản hồi hệ thống</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Báo lỗi hoặc đề xuất tính năng — đội ngũ quản trị sẽ xem và phản hồi qua trạng thái bên dưới.
      </p>

      <form onSubmit={onSubmit} className="mt-3 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="feedback-category" className="text-xs text-muted-foreground">
            Loại
          </label>
          <select
            id="feedback-category"
            value={category}
            onChange={(e) => setCategory(e.target.value as SystemFeedbackCategory)}
            className="rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground"
            data-rh-feedback-category
          >
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={4}
          maxLength={4000}
          placeholder="Mô tả lỗi hoặc ý tưởng của bạn (tối thiểu 5 ký tự)…"
          className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground"
          data-rh-feedback-message
        />
        {error ? (
          <ErrorBanner title="Không gửi được phản hồi" description={error} onDismiss={() => setError(null)} />
        ) : null}
        <Button type="submit" size="sm" disabled={submit.isPending} data-rh-feedback-submit>
          {submit.isPending ? "Đang gửi…" : "Gửi phản hồi"}
        </Button>
      </form>

      {items.length > 0 ? (
        <div className="mt-4 border-t border-border pt-3">
          <h3 className="text-xs font-semibold text-muted-foreground">Phản hồi đã gửi</h3>
          <ul className="mt-2 space-y-2" data-rh-feedback-history>
            {items.map((item) => {
              const badge = STATUS_BADGES[item.status] ?? STATUS_BADGES.open;
              return (
                <li key={item.id} className="rounded-md border border-border p-2 text-sm" data-rh-feedback-row>
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant={badge.variant}>{badge.label}</Badge>
                    <span className="text-xs text-muted-foreground">{timeVi(item.created_at)}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-foreground">{item.message}</p>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

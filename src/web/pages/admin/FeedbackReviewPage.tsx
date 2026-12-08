/**
 * `/admin/feedback` (§5.3, FE-21) — quality feedback review.
 * - Paginated stream of ratings + report reasons (canonical enum; a stray
 *   value renders as `other`).
 * - Helpful/unhelpful counts tallied over the CURRENTLY LOADED page only —
 *   there is NO "% satisfaction" metric anywhere (no BE aggregate; a
 *   percentage from paginated rows would be a fabrication).
 * - Comments: client-side idempotent PII masking as defense-in-depth (the
 *   BE already redacts server-side).
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Badge } from "@/shared/components/ui/badge";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { fetchAdminFeedback } from "@/web/services/adminService";
import { toApiErrorView } from "@/web/lib/errorMessages";
import { maskComment } from "@/web/lib/piiMasking";
import type { AIFeedbackReason } from "@/shared/types/feedback";

const REASON_LABELS: Record<AIFeedbackReason, string> = {
  inaccurate: "inaccurate",
  hallucination: "hallucination",
  harmful: "harmful",
  other: "other",
};

export function FeedbackReviewPage(): ReactNode {
  const [page, setPage] = useState(1);

  const query = useQuery({
    queryKey: ["admin", "feedback", page],
    queryFn: () => fetchAdminFeedback(page),
    placeholderData: (previous) => previous,
  });

  const rows = query.data?.items ?? [];
  const totalPages = query.data?.total_pages ?? 1;
  // Tally over the CURRENT page only — never a cross-page "% satisfaction".
  const helpful = rows.filter((row) => row.rating === "helpful").length;
  const unhelpful = rows.filter((row) => row.rating === "unhelpful").length;

  return (
    <section aria-label="Xem xét phản hồi" className="mt-8">
      <div className="flex items-center gap-4 text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <ThumbsUp className="h-4 w-4" aria-hidden /> {helpful} helpful (trang này)
        </span>
        <span className="inline-flex items-center gap-1">
          <ThumbsDown className="h-4 w-4" aria-hidden /> {unhelpful} unhelpful (trang này)
        </span>
        <span>{query.data ? `${query.data.total} bản ghi` : ""}</span>
      </div>

      {query.isError ? (
        <div className="mt-4">
          <ErrorBanner
            title="Không tải được feedback"
            description={toApiErrorView(query.error).detail}
            onDismiss={() => void query.refetch()}
          />
        </div>
      ) : null}

      {query.isPending ? (
        <div className="mt-4 space-y-2">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : rows.length === 0 ? (
        <div className="mt-4">
          <EmptyState title="Chưa có phản hồi nào" description="Đánh giá của người dùng sẽ xuất hiện tại đây." />
        </div>
      ) : (
        <div className="mt-4 space-y-2">
          {rows.map((row) => {
            const reason: AIFeedbackReason =
              row.report_reason && row.report_reason in REASON_LABELS ? row.report_reason : "other";
            return (
              <article key={row.id} className="rounded-lg border border-border bg-card p-3">
                <div className="flex items-center gap-3 text-sm">
                  {row.rating === "helpful" ? (
                    <span className="inline-flex items-center gap-1 text-green-600">
                      <ThumbsUp className="h-4 w-4" aria-hidden /> Helpful
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-destructive">
                      <ThumbsDown className="h-4 w-4" aria-hidden /> Unhelpful
                    </span>
                  )}
                  {row.report_reason ? <Badge variant="outline">{REASON_LABELS[reason]}</Badge> : null}
                  <time dateTime={row.created_at} className="ml-auto text-xs text-muted-foreground">
                    {new Date(row.created_at).toLocaleString()}
                  </time>
                </div>
                {row.comment ? (
                  <p className="mt-2 whitespace-pre-wrap text-sm text-foreground">{maskComment(row)}</p>
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      <nav aria-label="Phân trang" className="mt-4 flex items-center justify-center gap-4 text-sm">
        <Button variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => setPage((p) => p - 1)}>
          Trang trước
        </Button>
        <span className="text-muted-foreground">
          Trang {page}/{Math.max(1, totalPages)}
        </span>
        <Button variant="outline" disabled={page >= totalPages || query.isFetching} onClick={() => setPage((p) => p + 1)}>
          Trang sau
        </Button>
      </nav>
    </section>
  );
}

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
import { useTranslation } from "react-i18next";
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
import { formatDateTime } from "@/shared/i18n";
import type { AIFeedbackReason } from "@/shared/types/feedback";

/** Canonical reason enum (stray values fall back to `other`). */
const REASONS: readonly AIFeedbackReason[] = ["inaccurate", "hallucination", "harmful", "other"];

/** i18n key for a reason value: inaccurate → web.admin.feedbackReasonInaccurate. */
const reasonKey = (reason: AIFeedbackReason): string =>
  `web.admin.feedbackReason${reason.charAt(0).toUpperCase()}${reason.slice(1)}`;

export function FeedbackReviewPage(): ReactNode {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  // Server-side filters (F06-C9) — empty string = no filter for that facet.
  const [ratingFilter, setRatingFilter] = useState<"helpful" | "unhelpful" | "">("");
  const [reasonFilter, setReasonFilter] = useState<AIFeedbackReason | "">("");

  const query = useQuery({
    queryKey: ["admin", "feedback", page, { rating: ratingFilter, reason: reasonFilter }],
    queryFn: () =>
      fetchAdminFeedback(page, {
        rating: ratingFilter || undefined,
        reason: reasonFilter || undefined,
      }),
    placeholderData: (previous) => previous,
  });

  const rows = query.data?.items ?? [];
  const totalPages = query.data?.total_pages ?? 1;
  // Tally over the CURRENT page only — never a cross-page "% satisfaction".
  const helpful = rows.filter((row) => row.rating === "helpful").length;
  const unhelpful = rows.filter((row) => row.rating === "unhelpful").length;

  return (
    <section aria-label={t("web.admin.feedbackSection")} className="mt-8">
      <div className="flex items-center gap-4 text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <ThumbsUp className="h-4 w-4" aria-hidden /> {helpful} {t("web.admin.feedbackTallyHelpful")}
        </span>
        <span className="inline-flex items-center gap-1">
          <ThumbsDown className="h-4 w-4" aria-hidden /> {unhelpful} {t("web.admin.feedbackTallyUnhelpful")}
        </span>
        <span>{query.data ? t("web.admin.feedbackTotal", { count: query.data.total }) : ""}</span>
      </div>

      {/* F06-C9: server-side filter chips — each click resets to page 1. */}
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">{t("web.admin.feedbackFilterRating")}</span>
        {(["", "helpful", "unhelpful"] as const).map((value) => (
          <Button
            key={value || "all"}
            size="sm"
            variant={ratingFilter === value ? "default" : "outline"}
            aria-pressed={ratingFilter === value}
            onClick={() => {
              setRatingFilter(value);
              setPage(1);
            }}
          >
            {value === ""
              ? t("web.admin.feedbackFilterAll")
              : t(value === "helpful" ? "web.admin.feedbackRatingHelpful" : "web.admin.feedbackRatingUnhelpful")}
          </Button>
        ))}
        <span className="ml-3 text-muted-foreground">{t("web.admin.feedbackFilterReason")}</span>
        {(["", ...REASONS] as const).map((value) => (
          <Button
            key={value || "all"}
            size="sm"
            variant={reasonFilter === value ? "default" : "outline"}
            aria-pressed={reasonFilter === value}
            onClick={() => {
              setReasonFilter(value);
              setPage(1);
            }}
          >
            {value === "" ? t("web.admin.feedbackFilterAll") : t(reasonKey(value))}
          </Button>
        ))}
      </div>

      {query.isError ? (
        <div className="mt-4">
          <ErrorBanner
            title={t("web.admin.feedbackLoadFailed")}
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
          <EmptyState title={t("web.admin.feedbackEmpty")} description={t("web.admin.feedbackEmptyHint")} />
        </div>
      ) : (
        <div className="mt-4 space-y-2">
          {rows.map((row) => {
            const reason: AIFeedbackReason =
              row.report_reason && (REASONS as readonly string[]).includes(row.report_reason)
                ? (row.report_reason as AIFeedbackReason)
                : "other";
            return (
              <article key={row.id} className="rounded-lg border border-border bg-card p-3">
                <div className="flex items-center gap-3 text-sm">
                  {row.rating === "helpful" ? (
                    <span className="inline-flex items-center gap-1 text-green-600">
                      <ThumbsUp className="h-4 w-4" aria-hidden /> {t("web.admin.feedbackRatingHelpful")}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-destructive">
                      <ThumbsDown className="h-4 w-4" aria-hidden /> {t("web.admin.feedbackRatingUnhelpful")}
                    </span>
                  )}
                  {row.report_reason ? <Badge variant="outline">{t(reasonKey(reason))}</Badge> : null}
                  <time dateTime={row.created_at} className="ml-auto text-xs text-muted-foreground">
                    {formatDateTime(row.created_at)}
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

      <nav aria-label={t("web.common.pagination")} className="mt-4 flex items-center justify-center gap-4 text-sm">
        <Button variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => setPage((p) => p - 1)}>
          {t("web.common.prevPage")}
        </Button>
        <span className="text-muted-foreground">
          {t("web.common.pageOf", { page, total: Math.max(1, totalPages) })}
        </span>
        <Button variant="outline" disabled={page >= totalPages || query.isFetching} onClick={() => setPage((p) => p + 1)}>
          {t("web.common.nextPage")}
        </Button>
      </nav>
    </section>
  );
}

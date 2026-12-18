/**
 * `/admin/system-feedback` (F-FDBK) — triage of the portal's free-form
 * system feedback stream (bug reports / suggestions), distinct from
 * `/admin/feedback` (per-message AI ratings). Each row shows the submitter
 * email (BE-enriched), the optional `page_url` reproduction context, and a
 * status select (open → read → resolved); the mutation invalidates the
 * list so the row reflects its new state immediately.
 */
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Badge } from "@/shared/components/ui/badge";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { toast } from "@/shared/components/ui/use-toast";
import {
  fetchAdminSystemFeedback,
  patchAdminSystemFeedbackStatus,
} from "@/web/services/adminService";
import { toApiErrorView } from "@/web/lib/errorMessages";
import type {
  SystemFeedbackCategory,
  SystemFeedbackStatus,
} from "@/web/types/admin";

const STATUSES: ReadonlyArray<{ value: SystemFeedbackStatus | ""; label: string }> = [
  { value: "", label: "Tất cả" },
  { value: "open", label: "Chờ xử lý" },
  { value: "read", label: "Đã đọc" },
  { value: "resolved", label: "Đã xử lý" },
];

const CATEGORIES: ReadonlyArray<{ value: SystemFeedbackCategory | ""; label: string }> = [
  { value: "", label: "Tất cả" },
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

const categoryLabel = (value: string): string =>
  CATEGORIES.find((c) => c.value === value)?.label ?? "Khác";

export function SystemFeedbackAdminPage(): ReactNode {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<SystemFeedbackStatus | "">("");
  const [categoryFilter, setCategoryFilter] = useState<SystemFeedbackCategory | "">("");

  const query = useQuery({
    queryKey: ["admin", "system-feedback", page, { status: statusFilter, category: categoryFilter }],
    queryFn: () =>
      fetchAdminSystemFeedback(page, {
        status: statusFilter || undefined,
        category: categoryFilter || undefined,
      }),
    placeholderData: (previous) => previous,
  });

  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: SystemFeedbackStatus }) =>
      patchAdminSystemFeedbackStatus(id, status),
    onSuccess: () => {
      toast({ title: "Đã cập nhật trạng thái." });
      void queryClient.invalidateQueries({ queryKey: ["admin", "system-feedback"] });
    },
    onError: (error) => {
      toast({ title: "Không cập nhật được trạng thái", description: toApiErrorView(error).detail, variant: "destructive" });
    },
  });

  const rows = query.data?.items ?? [];
  const totalPages = query.data?.total_pages ?? 1;
  const openCount = query.data ? rows.filter((r) => r.status === "open").length : 0;

  return (
    <section aria-label="Phản hồi hệ thống" className="mt-8">
      <div className="flex items-center gap-4 text-sm text-muted-foreground">
        <span>{query.data ? `${query.data.total} phản hồi` : ""}</span>
        {openCount > 0 ? <span>{openCount} chờ xử lý (trang này)</span> : null}
      </div>

      {/* Server-side filter chips — each click resets to page 1. */}
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Trạng thái</span>
        {STATUSES.map((option) => (
          <Button
            key={option.value || "all"}
            size="sm"
            variant={statusFilter === option.value ? "default" : "outline"}
            aria-pressed={statusFilter === option.value}
            onClick={() => {
              setStatusFilter(option.value);
              setPage(1);
            }}
          >
            {option.label}
          </Button>
        ))}
        <span className="ml-3 text-muted-foreground">Loại</span>
        {CATEGORIES.map((option) => (
          <Button
            key={option.value || "all"}
            size="sm"
            variant={categoryFilter === option.value ? "default" : "outline"}
            aria-pressed={categoryFilter === option.value}
            onClick={() => {
              setCategoryFilter(option.value);
              setPage(1);
            }}
          >
            {option.label}
          </Button>
        ))}
      </div>

      {query.isError ? (
        <div className="mt-4">
          <ErrorBanner
            title="Không tải được phản hồi"
            description={toApiErrorView(query.error).detail}
            onDismiss={() => void query.refetch()}
          />
        </div>
      ) : null}

      {query.isPending ? (
        <div className="mt-4 space-y-2">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      ) : rows.length === 0 ? (
        <div className="mt-4">
          <EmptyState
            title="Chưa có phản hồi hệ thống nào"
            description="Phản hồi người dùng gửi từ trang Tài khoản sẽ xuất hiện tại đây."
          />
        </div>
      ) : (
        <div className="mt-4 space-y-2">
          {rows.map((row) => {
            const badge = STATUS_BADGES[row.status] ?? STATUS_BADGES.open;
            return (
              <article key={row.id} className="rounded-lg border border-border bg-card p-3" data-rh-system-feedback-row>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge variant={badge.variant}>{badge.label}</Badge>
                  <Badge variant="secondary">{categoryLabel(row.category)}</Badge>
                  <span className="text-muted-foreground">{row.user_email ?? "—"}</span>
                  <time dateTime={row.created_at} className="ml-auto text-xs text-muted-foreground">
                    {new Date(row.created_at).toLocaleString()}
                  </time>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm text-foreground">{row.message}</p>
                {row.page_url ? (
                  <p className="mt-1 truncate text-xs text-muted-foreground" title={row.page_url}>
                    Trang: {row.page_url}
                  </p>
                ) : null}
                <div className="mt-2 flex items-center gap-2 text-xs">
                  <label htmlFor={`fb-status-${row.id}`} className="text-muted-foreground">
                    Trạng thái
                  </label>
                  <select
                    id={`fb-status-${row.id}`}
                    value={row.status}
                    disabled={setStatus.isPending}
                    onChange={(e) =>
                      setStatus.mutate({ id: row.id, status: e.target.value as SystemFeedbackStatus })
                    }
                    className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
                    data-rh-feedback-status-select
                  >
                    <option value="open">Chờ xử lý</option>
                    <option value="read">Đã đọc</option>
                    <option value="resolved">Đã xử lý</option>
                  </select>
                </div>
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

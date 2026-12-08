/**
 * `/dashboard/history` (§4.2, FE-20) — searchable reading history.
 * Filters are QUERY PARAMS (`search`, `from`, `to`, `domain` — BE-28 server
 * side, inclusive UTC `YYYY-MM-DD` bounds, never client-side filtering of a
 * page). Pagination via the envelope's `total_pages`.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { fetchHistory } from "@/web/services/webPortalService";
import { toApiErrorView } from "@/web/lib/errorMessages";

const PAGE_SIZE = 20;

export function HistoryPage(): ReactNode {
  const [search, setSearch] = useState("");
  const [domain, setDomain] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);

  const query = useQuery({
    queryKey: ["web", "history", { search, domain, from, to, page }],
    queryFn: () => fetchHistory({ search, domain, from, to, page }),
    placeholderData: keepPreviousData,
  });

  function onSubmit(event: FormEvent): void {
    event.preventDefault();
    setPage(1); // new filters always restart at page 1
  }

  const items = query.data?.items ?? [];
  const totalPages = query.data?.total_pages ?? 1;

  return (
    <main className="mx-auto max-w-4xl px-6 py-10">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Lịch sử đọc</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {query.data ? `${query.data.total} mục` : "Đang tải…"}
          </p>
        </div>
        <Link to="/dashboard" className="text-sm text-primary underline">
          ← Dashboard
        </Link>
      </header>

      <form onSubmit={onSubmit} className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-5" aria-label="Bộ lọc lịch sử">
        <input
          aria-label="Tìm kiếm"
          placeholder="Tìm theo tiêu đề / URL"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="rounded-md border border-input bg-background px-3 py-2 text-sm sm:col-span-2"
        />
        <input
          aria-label="Domain"
          placeholder="domain (ví dụ: vnexpress.net)"
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
        <input
          aria-label="Từ ngày"
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
        <input
          aria-label="Đến ngày"
          type="date"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
        <Button type="submit" variant="secondary" className="sm:col-span-5">
          Áp dụng bộ lọc
        </Button>
      </form>

      {query.isError ? (
        <div className="mt-6">
          <ErrorBanner
            title="Không tải được lịch sử"
            description={toApiErrorView(query.error).detail}
            onDismiss={() => void query.refetch()}
          />
        </div>
      ) : null}

      <section aria-label="Danh sách lịch sử" className="mt-6 space-y-2">
        {query.isPending ? (
          <>
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </>
        ) : items.length === 0 ? (
          <EmptyState
            title="Không có mục nào"
            description="Chưa có mục nào khớp bộ lọc — hoặc lịch sử chưa được ghi (Privacy Mode / domain bị chặn)."
          />
        ) : (
          items.map((item) => (
            <article key={item.id} className="rounded-lg border border-border bg-card p-3">
              <div className="flex items-baseline justify-between gap-3">
                <a
                  href={item.page_url}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate text-sm font-medium text-foreground underline"
                >
                  {item.page_title ?? item.page_url}
                </a>
                <time dateTime={item.visited_at} className="shrink-0 text-xs text-muted-foreground">
                  {new Date(item.visited_at).toLocaleString()}
                </time>
              </div>
              <p className="mt-1 truncate text-xs text-muted-foreground">
                {new URL(item.page_url).hostname} · {item.reading_time_seconds}s đọc
              </p>
            </article>
          ))
        )}
      </section>

      <nav aria-label="Phân trang" className="mt-6 flex items-center justify-center gap-4 text-sm">
        <Button variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => setPage((p) => Math.max(1, p - 1))}>
          Trang trước
        </Button>
        <span className="text-muted-foreground">
          Trang {page}/{Math.max(1, totalPages)}
        </span>
        <Button
          variant="outline"
          disabled={page >= totalPages || query.isFetching}
          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
        >
          Trang sau
        </Button>
      </nav>
      <p className="mt-2 text-center text-xs text-muted-foreground">Tối đa {PAGE_SIZE} mục mỗi trang.</p>
    </main>
  );
}

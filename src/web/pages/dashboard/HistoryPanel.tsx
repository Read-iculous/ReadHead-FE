/**
 * Reading-history section of `/dashboard` (§4.2, FE-38 — moved from the old
 * standalone `/dashboard/history` route). Filters are QUERY PARAMS (`search`,
 * `from`, `to`, `domain` — BE-28 server side, inclusive UTC `YYYY-MM-DD`
 * bounds, never client-side filtering of a page); `from > to` is blocked
 * client-side; a page beyond `total_pages` returns `items: []` → empty state
 * + a Clear-filters button whenever a filter is active.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { fetchHistory } from "@/web/services/webPortalService";
import { toApiErrorView } from "@/web/lib/errorMessages";
import { formatDateTime } from "@/shared/i18n";

const PAGE_SIZE = 20;

/** cached_summary row: clamped to two lines with an inline expand toggle (F07-C11, owner 2026-12-12). */
function SummaryLine({ text }: { text: string }): ReactNode {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const isLong = text.length > 140;
  return (
    <p className={`mt-1 text-xs text-muted-foreground ${open ? "" : "line-clamp-2"}`} data-rh-summary>
      {text}{" "}
      {isLong && !open ? (
        <button
          type="button"
          className="text-primary underline"
          onClick={() => setOpen(true)}
          data-rh-summary-expand
        >
          {t("web.history.expand")}
        </button>
      ) : null}
      {isLong && open ? (
        <button
          type="button"
          className="text-primary underline"
          onClick={() => setOpen(false)}
          data-rh-summary-collapse
        >
          {t("web.history.collapse")}
        </button>
      ) : null}
    </p>
  );
}

export function HistoryPanel(): ReactNode {
  const { t } = useTranslation();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [domain, setDomain] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);

  const rangeInvalid = Boolean(from && to && from > to);

  const query = useQuery({
    queryKey: ["web", "history", { search, domain, from, to, page }],
    queryFn: () => fetchHistory({ search, domain, from, to, page }),
    placeholderData: keepPreviousData,
    enabled: !rangeInvalid,
  });

  function onSubmit(event: FormEvent): void {
    event.preventDefault();
    if (from && to && from > to) return; // from > to → blocked client-side
    setSearch(searchInput);
    setPage(1); // new filters always restart at page 1
  }

  const filtersActive = Boolean(search || domain || from || to);
  const items = query.data?.items ?? [];
  const totalPages = query.data?.total_pages ?? 1;

  return (
    <section aria-label={t("web.history.heading")} className="rounded-lg border border-border bg-card p-4" data-rh-history>
      <h2 className="text-sm font-semibold text-foreground">{t("web.history.heading")}</h2>

      <form onSubmit={onSubmit} className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-5" aria-label={t("web.history.filtersAria")}>
        <input
          aria-label={t("web.history.searchAria")}
          placeholder={t("web.history.searchPlaceholder")}
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          className="rounded-md border border-input bg-background px-3 py-2 text-sm sm:col-span-2"
        />
        <input
          aria-label={t("web.history.domainAria")}
          placeholder={t("web.history.domainPlaceholder")}
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
        <input
          aria-label={t("web.history.fromAria")}
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
        <input
          aria-label={t("web.history.toAria")}
          type="date"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
        <Button type="submit" variant="secondary" className="sm:col-span-5">
          {t("web.history.applyFilters")}
        </Button>
      </form>
      {from && to && from > to ? (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {t("web.history.invalidRange")}
        </p>
      ) : null}

      {query.isError ? (
        <div className="mt-4">
          <ErrorBanner
            title={t("web.history.loadError")}
            description={toApiErrorView(query.error).detail}
            onDismiss={() => void query.refetch()}
          />
        </div>
      ) : null}

      <div className="mt-4 space-y-2">
        {/* F07-C4: while the range is invalid the query is DISABLED (no API
          call) — keepPreviousData keeps the last list visible instead of
          flashing skeletons, so the user sees what was there plus the alert. */}
      {query.isPending ? (
          <>
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </>
        ) : items.length === 0 ? (
          <EmptyState
            title={t("web.history.emptyTitle")}
            description={
              filtersActive
                ? t("web.history.emptyFiltered")
                : t("web.history.emptyAll")
            }
            action={
              filtersActive ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setSearchInput("");
                    setSearch("");
                    setDomain("");
                    setFrom("");
                    setTo("");
                    setPage(1);
                  }}
                >
                  {t("web.history.clearFilters")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          items.map((item) => (
            <article key={item.id} className="rounded-lg border border-border bg-card p-3">
              <div className="flex items-baseline justify-between gap-3">
                <a
                  href={item.page_url}
                  target="_blank"
                  rel="noreferrer"
                  title={item.page_url}
                  className="truncate text-sm font-medium text-foreground underline"
                >
                  {item.page_title ?? item.page_url}
                </a>
                {/* UTC on the wire, rendered in the user's local time (§4.2). */}
                <time dateTime={item.visited_at} className="shrink-0 text-xs text-muted-foreground">
                  {formatDateTime(item.visited_at)}
                </time>
              </div>
              <p className="mt-1 truncate text-xs text-muted-foreground">
                {new URL(item.page_url).hostname} · {t("web.history.readSeconds", { seconds: item.reading_time_seconds })}
              </p>
              {item.cached_summary ? <SummaryLine text={item.cached_summary} /> : null}
            </article>
          ))
        )}
      </div>

      <nav aria-label={t("web.history.paginationAria")} className="mt-4 flex items-center justify-center gap-4 text-sm">
        <Button variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => setPage((p) => Math.max(1, p - 1))}>
          {t("web.history.prevPage")}
        </Button>
        <span className="text-muted-foreground">
          {t("web.history.pageInfo", { page, total: Math.max(1, totalPages) })}
        </span>
        <Button
          variant="outline"
          disabled={page >= totalPages || query.isFetching}
          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
        >
          {t("web.history.nextPage")}
        </Button>
      </nav>
      <p className="mt-2 text-center text-xs text-muted-foreground">{t("web.history.pageSizeNote", { count: PAGE_SIZE })}</p>
    </section>
  );
}

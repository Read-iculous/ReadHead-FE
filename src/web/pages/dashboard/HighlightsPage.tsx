/**
 * `/highlights` (§4.5, FE-20) — Saved Highlights management.
 * Server-backed pagination at 200/page with the BE's `page_url` filter
 * (validation 08 F01-C7); the date range filters the fetched page
 * client-side (the list endpoint has no date params — F01-C9 convention).
 * Jump-to-source (the page URL is the only source the portal has — the BE
 * stores no anchor), optimistic note/color edit via PATCH: a failed edit
 * ROLLS BACK to the stored value + error toast (F02-C8), and a 404 means
 * the highlight is already gone cross-device → the row disappears + toast
 * (F02-C3). Deletion asks a one-step confirm (F02-C4).
 */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { toast } from "@/shared/components/ui/use-toast";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import {
  deleteWebHighlight,
  fetchWebHighlightsPage,
  patchWebHighlight,
} from "@/web/services/webPortalService";
import { toApiErrorView } from "@/web/lib/errorMessages";
import { HIGHLIGHT_COLORS, type HighlightColor, type HighlightItem } from "@/shared/types/highlights";
import type { Page } from "@/web/types/portal";

type HighlightsPageData = Page<HighlightItem>;

const COLOR_DOT: Record<HighlightColor, string> = {
  yellow: "bg-yellow-400",
  green: "bg-green-400",
  blue: "bg-blue-400",
  pink: "bg-pink-400",
};

/** Apply a row-level change to every cached highlights page (all pages stay). */
function mapEveryPage(
  queryClient: QueryClient,
  updater: (rows: HighlightItem[]) => HighlightItem[],
): void {
  queryClient.setQueriesData<HighlightsPageData>({ queryKey: ["web", "highlights"] }, (old) =>
    old ? { ...old, items: updater(old.items) } : old,
  );
}

/** Drop a row from every cached page (404/delete — it is gone cross-device). */
function dropEverywhere(queryClient: QueryClient, id: string): void {
  queryClient.setQueriesData<HighlightsPageData>({ queryKey: ["web", "highlights"] }, (old) => {
    if (!old) return old;
    const items = old.items.filter((row) => row.id !== id);
    return items.length === old.items.length
      ? old
      : { ...old, items, total: Math.max(0, old.total - 1) };
  });
}

function HighlightRow({ item }: { item: HighlightItem }): ReactNode {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [note, setNote] = useState(item.user_note ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const patch = useMutation({
    mutationFn: (input: { user_note?: string | null; color?: HighlightColor }) =>
      patchWebHighlight(item.id, input),
    // Optimistic: recolor/record instantly; reconcile from the response.
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: ["web", "highlights"] });
      const previous = queryClient.getQueriesData<HighlightsPageData>({
        queryKey: ["web", "highlights"],
      });
      const originalNote =
        previous[0]?.[1]?.items.find((row) => row.id === item.id)?.user_note ?? "";
      mapEveryPage(queryClient, (rows) =>
        rows.map((row) => (row.id === item.id ? { ...row, ...input } : row)),
      );
      return { previous, originalNote };
    },
    onSuccess: (updated) => {
      mapEveryPage(queryClient, (rows) =>
        rows.map((row) => (row.id === updated.id ? updated : row)),
      );
    },
    onError: (error: unknown, _input, context) => {
      if (context) {
        for (const [key, data] of context.previous) queryClient.setQueryData(key, data);
      }
      const view = toApiErrorView(error);
      if (view.status === 404) {
        // Already gone cross-device — the row disappears + toast (F02-C3,
        // validation 08 BUG #7; there is deliberately NO muted leftover row).
        dropEverywhere(queryClient, item.id);
        void queryClient.invalidateQueries({ queryKey: ["web", "highlights"] });
        toast({ variant: "destructive", title: t("web.highlights.notFoundToast") });
      } else {
        // F02-C8 (validation 08 BUG #9): a failed edit rolls back — the
        // textarea returns to the stored value and the error is announced;
        // nothing is silently kept as if it had saved.
        setNote(context?.originalNote ?? (item.user_note ?? ""));
        toast({ variant: "destructive", title: view.detail });
      }
    },
  });

  const remove = useMutation({
    mutationFn: () => deleteWebHighlight(item.id),
    onSuccess: () => {
      dropEverywhere(queryClient, item.id);
      void queryClient.invalidateQueries({ queryKey: ["web", "highlights"] });
      toast({ variant: "success", title: t("web.highlights.deletedToast") });
      setConfirmDelete(false);
    },
    onError: (error: unknown) => {
      const view = toApiErrorView(error);
      if (view.status === 404) {
        // Already gone cross-device — dropping the row IS the success outcome.
        dropEverywhere(queryClient, item.id);
        void queryClient.invalidateQueries({ queryKey: ["web", "highlights"] });
        toast({ variant: "success", title: t("web.highlights.deletedToast") });
      } else {
        toast({ variant: "destructive", title: view.detail });
      }
      setConfirmDelete(false);
    },
  });

  return (
    <article className="rounded-lg border border-border bg-card p-4" aria-label="Highlight">
      <div className="flex items-center justify-between gap-3">
        <a
          href={item.page_url}
          target="_blank"
          rel="noreferrer"
          className="truncate text-xs text-primary underline"
        >
          {t("web.highlights.openSource")}
        </a>
      </div>
      <blockquote
        className="mt-2 border-l-2 border-primary/60 pl-3 text-sm text-foreground"
        title={item.highlighted_text.length > 240 ? item.highlighted_text : undefined}
      >
        {item.highlighted_text.length > 240
          ? `${item.highlighted_text.slice(0, 240)}…`
          : item.highlighted_text}
      </blockquote>

      <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label={t("web.highlights.colorGroupAria")}>
        {HIGHLIGHT_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={t("web.highlights.colorAria", { color })}
            aria-pressed={item.color === color}
            disabled={patch.isPending}
            onClick={() => patch.mutate({ color })}
            className={`h-5 w-5 rounded-full ${COLOR_DOT[color]} ${
              item.color === color ? "ring-2 ring-primary ring-offset-1" : "opacity-70"
            }`}
          />
        ))}
        <span className="ml-auto text-xs text-muted-foreground">
          {t("web.highlights.updated", { date: new Date(item.updated_at).toLocaleDateString() })}
        </span>
      </div>

      <label className="mt-3 block text-xs font-medium text-muted-foreground" htmlFor={`note-${item.id}`}>
        {t("web.highlights.noteLabel")}
      </label>
      <textarea
        id={`note-${item.id}`}
        value={note}
        maxLength={10_000}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => {
          if (note !== (item.user_note ?? "")) patch.mutate({ user_note: note || null });
        }}
        rows={2}
        className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
      />

      <div className="mt-3 flex justify-end">
        <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(true)}>
          {t("web.highlights.delete")}
        </Button>
      </div>

      {/* One-step delete confirm (§4.5, F02-C4). */}
      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("web.highlights.deleteConfirmTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t("web.highlights.deleteConfirmDescription")}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              {t("web.highlights.cancel")}
            </Button>
            <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
              {t("web.highlights.confirmDelete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </article>
  );
}

export function HighlightsPage(): ReactNode {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [urlInput, setUrlInput] = useState("");
  const [pageUrl, setPageUrl] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  // from > to → blocked client-side (same convention as /quiz history).
  const rangeInvalid = Boolean(from && to && from > to);
  const list = useQuery({
    queryKey: ["web", "highlights", page, pageUrl],
    queryFn: () => fetchWebHighlightsPage({ page, page_url: pageUrl || undefined }),
    placeholderData: (previous) => previous,
    enabled: !rangeInvalid,
  });

  // The date range filters the ALREADY-FETCHED page client-side (F01-C9).
  const dateFiltered = Boolean(from && to && !rangeInvalid) || Boolean(from) || Boolean(to);
  const rows = (list.data?.items ?? []).filter((row) => {
    if (!dateFiltered || rangeInvalid) return true;
    const day = row.created_at.slice(0, 10);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  });
  const filtered = Boolean(pageUrl) || dateFiltered;
  const totalPages = list.data?.total_pages ?? 1;

  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("web.highlights.heading")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {list.data ? t("web.highlights.count", { count: list.data.total }) : t("web.highlights.loading")}
          </p>
        </div>
        <Link to="/dashboard" className="text-sm text-primary underline">
          {t("web.highlights.backToDashboard")}
        </Link>
      </header>

      <form
        aria-label={t("web.highlights.filterGroupAria")}
        className="mt-4 flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
          setPageUrl(urlInput.trim());
        }}
      >
        <div className="flex flex-col gap-1">
          <label htmlFor="hl-filter-url" className="text-xs font-medium text-muted-foreground">
            {t("web.highlights.filterUrlLabel")}
          </label>
          <input
            id="hl-filter-url"
            type="search"
            className="w-64 rounded-md border bg-background p-2 text-sm"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="hl-filter-from" className="text-xs font-medium text-muted-foreground">
            {t("web.highlights.filterFrom")}
          </label>
          <input
            id="hl-filter-from"
            type="date"
            className="rounded-md border bg-background p-2 text-sm"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="hl-filter-to" className="text-xs font-medium text-muted-foreground">
            {t("web.highlights.filterTo")}
          </label>
          <input
            id="hl-filter-to"
            type="date"
            className="rounded-md border bg-background p-2 text-sm"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        <Button type="submit" variant="outline" size="sm">
          {t("web.highlights.applyFilter")}
        </Button>
        {filtered ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setUrlInput("");
              setPageUrl("");
              setFrom("");
              setTo("");
              setPage(1);
            }}
          >
            {t("web.highlights.clearFilter")}
          </Button>
        ) : null}
      </form>
      {rangeInvalid ? (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {t("web.highlights.invalidRange")}
        </p>
      ) : null}

      {list.isError ? (
        <div className="mt-6">
          <ErrorBanner
            title={t("web.highlights.loadError")}
            description={toApiErrorView(list.error).detail}
            onDismiss={() => void list.refetch()}
          />
        </div>
      ) : null}

      <section aria-label={t("web.highlights.listAria")} className="mt-6 space-y-4">
        {list.isPending ? (
          <>
            <Skeleton className="h-40" />
            <Skeleton className="h-40" />
          </>
        ) : rows.length === 0 ? (
          filtered ? (
            <EmptyState
              title={t("web.highlights.noMatchTitle")}
              description={t("web.highlights.noMatchDescription")}
            />
          ) : (
            <EmptyState
              title={t("web.highlights.emptyTitle")}
              description={t("web.highlights.emptyDescription")}
            />
          )
        ) : (
          rows.map((item) => <HighlightRow key={item.id} item={item} />)
        )}
      </section>

      {totalPages > 1 ? (
        <nav
          className="mt-6 flex items-center justify-center gap-3"
          aria-label={t("web.highlights.paginationAria")}
        >
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            {t("web.highlights.prevPage")}
          </Button>
          <span className="text-sm text-muted-foreground">
            {t("web.highlights.pageInfo", { page, total: totalPages })}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            {t("web.highlights.nextPage")}
          </Button>
        </nav>
      ) : null}
    </main>
  );
}

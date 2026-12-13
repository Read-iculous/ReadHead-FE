/**
 * `/highlights` (§4.5, FE-20) — Saved Highlights management.
 * Jump-to-source (the page URL is the only source the portal has — the BE
 * stores no anchor), optimistic note/color edit via PATCH, per-row delete
 * (optimistic), illustrated empty state, and a muted "no longer on page"
 * state for stale anchors (the portal cannot verify anchors, so a highlight
 * whose page is unreachable shows muted, matching the extension's semantics).
 */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Badge } from "@/shared/components/ui/badge";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { toast } from "@/shared/components/ui/use-toast";
import {
  deleteWebHighlight,
  fetchWebHighlights,
  patchWebHighlight,
} from "@/web/services/webPortalService";
import { toApiErrorView } from "@/web/lib/errorMessages";
import { HIGHLIGHT_COLORS, type HighlightColor, type HighlightItem } from "@/shared/types/highlights";

const COLOR_DOT: Record<HighlightColor, string> = {
  yellow: "bg-yellow-400",
  green: "bg-green-400",
  blue: "bg-blue-400",
  pink: "bg-pink-400",
};

function HighlightRow({ item }: { item: HighlightItem }): ReactNode {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [note, setNote] = useState(item.user_note ?? "");
  const [stale, setStale] = useState(false); // 404 → gone on the source page

  const patch = useMutation({
    mutationFn: (input: { user_note?: string | null; color?: HighlightColor }) =>
      patchWebHighlight(item.id, input),
    // Optimistic: recolor/record instantly; reconcile from the response.
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: ["web", "highlights"] });
      const previous = queryClient.getQueryData<HighlightItem[]>(["web", "highlights"]);
      queryClient.setQueryData<HighlightItem[]>(["web", "highlights"], (old) =>
        (old ?? []).map((row) => (row.id === item.id ? { ...row, ...input } : row)),
      );
      return { previous };
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<HighlightItem[]>(["web", "highlights"], (old) =>
        (old ?? []).map((row) => (row.id === updated.id ? updated : row)),
      );
    },
    onError: (error: unknown, _input, context) => {
      if (context?.previous) queryClient.setQueryData(["web", "highlights"], context.previous);
      const view = toApiErrorView(error);
      if (view.status === 404) setStale(true); // tombstoned on another device
      else toast({ variant: "destructive", title: view.detail });
    },
  });

  const remove = useMutation({
    mutationFn: () => deleteWebHighlight(item.id),
    onSuccess: () => {
      queryClient.setQueryData<HighlightItem[]>(["web", "highlights"], (old) =>
        (old ?? []).filter((row) => row.id !== item.id),
      );
      toast({ variant: "success", title: t("web.highlights.deletedToast") });
    },
    onError: (error: unknown) => {
      const view = toApiErrorView(error);
      if (view.status === 404) {
        // Already gone cross-device — drop the row silently.
        queryClient.setQueryData<HighlightItem[]>(["web", "highlights"], (old) =>
          (old ?? []).filter((row) => row.id !== item.id),
        );
      } else {
        toast({ variant: "destructive", title: view.detail });
      }
    },
  });

  return (
    <article
      className={`rounded-lg border border-border bg-card p-4 ${stale ? "opacity-60" : ""}`}
      aria-label="Highlight"
    >
      <div className="flex items-center justify-between gap-3">
        <a
          href={item.page_url}
          target="_blank"
          rel="noreferrer"
          className="truncate text-xs text-primary underline"
        >
          {t("web.highlights.openSource")}
        </a>
        {stale ? <Badge variant="outline">{t("web.highlights.staleBadge")}</Badge> : null}
      </div>
      <blockquote className="mt-2 border-l-2 border-primary/60 pl-3 text-sm text-foreground">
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
            disabled={stale || patch.isPending}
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
        disabled={stale}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => {
          if (note !== (item.user_note ?? "")) patch.mutate({ user_note: note || null });
        }}
        rows={2}
        className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
      />

      <div className="mt-3 flex justify-end">
        <Button variant="ghost" size="sm" disabled={remove.isPending} onClick={() => remove.mutate()}>
          {t("web.highlights.delete")}
        </Button>
      </div>
    </article>
  );
}

export function HighlightsPage(): ReactNode {
  const { t } = useTranslation();
  const query = useQuery({ queryKey: ["web", "highlights"], queryFn: fetchWebHighlights });

  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("web.highlights.heading")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {query.data ? t("web.highlights.count", { count: query.data.length }) : t("web.highlights.loading")}
          </p>
        </div>
        <Link to="/dashboard" className="text-sm text-primary underline">
          {t("web.highlights.backToDashboard")}
        </Link>
      </header>

      {query.isError ? (
        <div className="mt-6">
          <ErrorBanner
            title={t("web.highlights.loadError")}
            description={toApiErrorView(query.error).detail}
            onDismiss={() => void query.refetch()}
          />
        </div>
      ) : null}

      <section aria-label={t("web.highlights.listAria")} className="mt-6 space-y-4">
        {query.isPending ? (
          <>
            <Skeleton className="h-40" />
            <Skeleton className="h-40" />
          </>
        ) : (query.data ?? []).length === 0 ? (
          <EmptyState
            title={t("web.highlights.emptyTitle")}
            description={t("web.highlights.emptyDescription")}
          />
        ) : (
          query.data!.map((item) => <HighlightRow key={item.id} item={item} />)
        )}
      </section>
    </main>
  );
}

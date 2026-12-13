/**
 * `/conversations` (§4.6, FE-38) — cross-device conversation management:
 * paginated list with server-backed `search`, full PageData counters, inline
 * rename (`PATCH {title}` — deliberately NO version), per-row delete (an
 * in-flight stream answers `409 CONVERSATION_BUSY` → wait toast, NEVER an
 * auto-retry, ADR-09), the destructive bulk wipe with `skipped_streaming`
 * reporting, and a message viewer that opens at the NEWEST page and prepends
 * older pages on demand ("load older", validation 08 BUG #10) — never one
 * giant fetch. History responses carry NO citation array, so none is rendered.
 *
 * Validation 2026-12-13: every string goes through i18n
 * (`web.conversations.*`) and the shared PortalNav (back-nav + logout) sits
 * under the title.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { toast } from "@/shared/components/ui/use-toast";
import { ApiError } from "@/shared/services/apiClient";
import { formatDateTime } from "@/shared/i18n";
import { PortalNav } from "@/web/pages/PortalNav";
import {
  deleteAllConversations,
  deleteConversation,
  fetchConversationMessages,
  fetchConversations,
  renameConversation,
} from "@/web/services/webPortalService";
import type { ConversationMessage, ConversationSummary } from "@/web/types/portal";

function formatWhen(iso: string): string {
  return formatDateTime(iso);
}

export function ConversationsPage(): ReactNode {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<ConversationSummary | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [confirmWipe, setConfirmWipe] = useState(false);

  const list = useQuery({
    queryKey: ["web", "conversations", page, search],
    queryFn: () => fetchConversations({ page, search }),
    placeholderData: (previous) => previous,
  });

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: ["web", "conversations"] });
    void queryClient.invalidateQueries({ queryKey: ["web"] });
  };

  const rename = useMutation({
    mutationFn: (vars: { id: string; title: string }) => renameConversation(vars.id, vars.title),
    onSuccess: () => {
      setRenaming(null);
      invalidate();
      toast({ title: t("web.conversations.renamed") });
    },
    onError: (error) =>
      toast({
        title: t("web.conversations.renameFailed"),
        description: error instanceof ApiError ? error.code : undefined,
        variant: "destructive",
      }),
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteConversation(id),
    onSuccess: () => {
      if (openId) setOpenId(null);
      invalidate();
      toast({ title: t("web.conversations.deleted") });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409 && error.code === "CONVERSATION_BUSY") {
        // ADR-09: the conversation is streaming — ask the user to wait; the
        // UI NEVER auto-retries a failed request.
        toast({
          title: t("web.conversations.busyTitle"),
          description: t("web.conversations.busyDescription"),
          variant: "destructive",
        });
        return;
      }
      toast({ title: t("web.conversations.deleteFailed"), variant: "destructive" });
    },
  });

  const wipe = useMutation({
    mutationFn: deleteAllConversations,
    onSuccess: (result) => {
      setConfirmWipe(false);
      setOpenId(null);
      invalidate();
      toast({
        title: t("web.conversations.wipeDone", { count: result.deleted_count }),
        description:
          result.skipped_streaming > 0
            ? t("web.conversations.wipeSkipped", { count: result.skipped_streaming })
            : undefined,
      });
    },
    onError: () => toast({ title: t("web.conversations.deleteFailed"), variant: "destructive" }),
  });

  function submitSearch(event: FormEvent): void {
    event.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  }

  const rows = list.data?.items ?? [];
  const totalPages = list.data?.total_pages ?? 1;
  const total = list.data?.total ?? 0;

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6" data-rh-conversations>
      <header className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">{t("web.conversations.title")}</h1>
            <p className="text-sm text-muted-foreground">{t("web.conversations.subtitle")}</p>
            {/* Full PageData counters (§4.6, F03-C1): total alongside page x/y. */}
            <p className="text-sm text-muted-foreground" data-rh-conv-total>
              {list.data ? t("web.conversations.totalCount", { count: total }) : t("web.conversations.loading")}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setConfirmWipe(true)} disabled={total === 0}>
            {t("web.conversations.wipeButton")}
          </Button>
        </div>
        <PortalNav />
      </header>

      <form className="flex gap-2" onSubmit={submitSearch}>
        <input
          type="search"
          aria-label={t("web.conversations.searchAria")}
          placeholder={t("web.conversations.searchPlaceholder")}
          className="w-full rounded-md border bg-background p-2 text-sm"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
        <Button type="submit" variant="outline">
          {t("web.conversations.searchAction")}
        </Button>
        {search ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setSearchInput("");
              setSearch("");
              setPage(1);
            }}
          >
            {t("web.conversations.clearFilter")}
          </Button>
        ) : null}
      </form>

      {list.isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : list.isError ? (
        <ErrorBanner
          title={t("web.conversations.loadError")}
          description={t("web.conversations.loadErrorHint")}
          onDismiss={() => void list.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={search ? t("web.conversations.emptySearchTitle") : t("web.conversations.emptyTitle")}
          description={
            search
              ? t("web.conversations.emptySearchDescription")
              : t("web.conversations.emptyDescription")
          }
          action={
            search ? (
              <Button
                variant="outline"
                onClick={() => {
                  setSearchInput("");
                  setSearch("");
                  setPage(1);
                }}
              >
                {t("web.conversations.clearFilters")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="space-y-2">
          {rows.map((conversation) => (
            <li key={conversation.id} className="rounded-md border p-3" data-rh-conversation-row={conversation.id}>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="text-left text-sm font-medium hover:underline"
                  onClick={() => setOpenId(openId === conversation.id ? null : conversation.id)}
                >
                  {conversation.title}
                </button>
                {conversation.page_title ? <Badge variant="outline">{conversation.page_title}</Badge> : null}
                <span className="ml-auto text-xs text-muted-foreground">{formatWhen(conversation.updated_at)}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setRenaming(conversation);
                    setRenameTitle(conversation.title);
                  }}
                >
                  {t("web.conversations.rename")}
                </Button>
                {conversation.page_url ? (
                  <Button variant="ghost" size="sm" asChild>
                    <a href={conversation.page_url} target="_blank" rel="noreferrer">
                      {t("web.conversations.openOriginal")}
                    </a>
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(conversation.id)}
                >
                  {t("web.conversations.delete")}
                </Button>
              </div>
              {openId === conversation.id ? <ConversationMessages conversationId={conversation.id} /> : null}
            </li>
          ))}
        </ul>
      )}

      {totalPages > 1 ? (
        <nav className="flex items-center justify-center gap-3" aria-label={t("web.conversations.paginationAria")}>
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            {t("web.conversations.prev")}
          </Button>
          <span className="text-sm text-muted-foreground">
            {t("web.conversations.pageInfo", { page, total: totalPages })}
          </span>
          <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
            {t("web.conversations.next")}
          </Button>
        </nav>
      ) : null}

      {/* Rename */}
      <Dialog open={renaming !== null} onOpenChange={(open) => !open && setRenaming(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("web.conversations.renameDialogTitle")}</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const title = renameTitle.trim();
              if (!renaming || !title || title.length > 255) return;
              rename.mutate({ id: renaming.id, title });
            }}
          >
            <input
              type="text"
              aria-label={t("web.conversations.renameAria")}
              className="w-full rounded-md border bg-background p-2 text-sm"
              value={renameTitle}
              maxLength={255}
              onChange={(e) => setRenameTitle(e.target.value)}
              autoFocus
            />
            <DialogFooter className="mt-4">
              <Button type="button" variant="outline" onClick={() => setRenaming(null)}>
                {t("web.conversations.cancel")}
              </Button>
              <Button type="submit" disabled={!renameTitle.trim() || rename.isPending}>
                {t("web.conversations.save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Bulk wipe — destructive scope verbatim (§4.6). */}
      <Dialog open={confirmWipe} onOpenChange={setConfirmWipe}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("web.conversations.wipeDialogTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t("web.conversations.wipeBody")}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmWipe(false)}>
              {t("web.conversations.cancel")}
            </Button>
            <Button variant="destructive" disabled={wipe.isPending} onClick={() => wipe.mutate()}>
              {t("web.conversations.wipeConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * Progressive DESC viewer (validation 08 BUG #10, §4.6): opening a
 * conversation shows the NEWEST page (order=desc page 1, rendered
 * oldest→newest); "Xem tin nhắn cũ hơn" fetches the NEXT (older) page and
 * PREPENDS it — the part already read stays exactly where it is, and the
 * browser's native scroll anchoring keeps the viewport stable.
 */
function ConversationMessages({ conversationId }: { conversationId: string }): ReactNode {
  const { t } = useTranslation();
  const newest = useQuery({
    queryKey: ["web", "conversation-messages", conversationId],
    queryFn: () => fetchConversationMessages(conversationId, { page: 1, order: "desc" }),
    placeholderData: (previous) => previous,
  });
  const [olderPages, setOlderPages] = useState<ConversationMessage[][]>([]);
  const [nextPage, setNextPage] = useState(2);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState(false);

  const totalPages = newest.data?.total_pages ?? 1;
  const hasOlder = nextPage <= totalPages;

  async function loadOlder(): Promise<void> {
    if (loadingOlder || !hasOlder) return;
    setLoadingOlder(true);
    setOlderError(false);
    try {
      const older = await fetchConversationMessages(conversationId, { page: nextPage, order: "desc" });
      setOlderPages((pages) => [...pages, older.items]);
      setNextPage((page) => page + 1);
    } catch {
      setOlderError(true);
    } finally {
      setLoadingOlder(false);
    }
  }

  if (newest.isLoading) return <Skeleton className="mt-3 h-20 w-full" />;
  if (newest.isError)
    return (
      <div className="mt-3">
        <ErrorBanner title={t("web.conversations.loadMessagesError")} onDismiss={() => void newest.refetch()} />
      </div>
    );

  // Chronological display (oldest at top): every page arrives DESC, so each
  // page is reversed; accumulated older pages render above the newest page.
  const items = [
    ...[...olderPages].reverse().flatMap((older) => [...older].reverse()),
    ...[...(newest.data?.items ?? [])].reverse(),
  ];

  return (
    <div className="mt-3 space-y-2 rounded-md bg-muted/40 p-3" data-rh-messages>
      {hasOlder ? (
        <Button variant="ghost" size="sm" disabled={loadingOlder} onClick={() => void loadOlder()}>
          {t("web.conversations.loadOlder")}
        </Button>
      ) : null}
      {olderError ? (
        <p role="alert" className="text-xs text-destructive">
          {t("web.conversations.loadOlderError")}
        </p>
      ) : null}
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("web.conversations.emptyMessages")}</p>
      ) : (
        items.map((message) => (
          <div
            key={message.id}
            className="text-sm [content-visibility:auto] [contain-intrinsic-size:auto_72px]"
          >
            <span className="font-medium">{message.sender_role === "assistant" ? "ReadHead" : t("web.conversations.you")}</span>
            <span className="ml-2 text-xs text-muted-foreground">{formatWhen(message.created_at)}</span>
            <p className="whitespace-pre-wrap">{message.content}</p>
          </div>
        ))
      )}
    </div>
  );
}

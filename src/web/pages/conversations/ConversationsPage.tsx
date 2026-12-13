/**
 * `/conversations` (§4.6, FE-38) — cross-device conversation management:
 * paginated list with server-backed `search`, full PageData counters, inline
 * rename (`PATCH {title}` — deliberately NO version), per-row delete (an
 * in-flight stream answers `409 CONVERSATION_BUSY` → wait toast, NEVER an
 * auto-retry, ADR-09), the destructive bulk wipe with `skipped_streaming`
 * reporting, and a message viewer that opens at the NEWEST page and prepends
 * older pages on demand ("load older", validation 08 BUG #10) — never one
 * giant fetch. History responses carry NO citation array, so none is rendered.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { toast } from "@/shared/components/ui/use-toast";
import { ApiError } from "@/shared/services/apiClient";
import { formatDateTime } from "@/shared/i18n";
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
      toast({ title: "Đã đổi tên hội thoại" });
    },
    onError: (error) =>
      toast({
        title: "Không đổi được tên",
        description: error instanceof ApiError ? error.code : undefined,
        variant: "destructive",
      }),
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteConversation(id),
    onSuccess: () => {
      if (openId) setOpenId(null);
      invalidate();
      toast({ title: "Đã xóa hội thoại" });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409 && error.code === "CONVERSATION_BUSY") {
        // ADR-09: the conversation is streaming — ask the user to wait; the
        // UI NEVER auto-retries a failed request.
        toast({ title: "Hội thoại đang stream", description: "Chờ stream kết thúc rồi xóa lại.", variant: "destructive" });
        return;
      }
      toast({ title: "Không xóa được hội thoại", variant: "destructive" });
    },
  });

  const wipe = useMutation({
    mutationFn: deleteAllConversations,
    onSuccess: (result) => {
      setConfirmWipe(false);
      setOpenId(null);
      invalidate();
      toast({
        title: `Đã xóa ${result.deleted_count} hội thoại`,
        description:
          result.skipped_streaming > 0
            ? `${result.skipped_streaming} hội thoại vẫn đang stream nên chưa bị xóa.`
            : undefined,
      });
    },
    onError: () => toast({ title: "Không xóa được hội thoại", variant: "destructive" }),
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
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Hội thoại</h1>
          <p className="text-sm text-muted-foreground">Lịch sử chat đồng bộ từ extension trên mọi thiết bị.</p>
          {/* Full PageData counters (§4.6, F03-C1): total alongside page x/y. */}
          <p className="text-sm text-muted-foreground" data-rh-conv-total>
            {list.data ? `${total} hội thoại` : "Đang tải…"}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setConfirmWipe(true)} disabled={total === 0}>
          Xóa tất cả hội thoại
        </Button>
      </header>

      <form className="flex gap-2" onSubmit={submitSearch}>
        <input
          type="search"
          aria-label="Tìm kiếm hội thoại"
          placeholder="Tìm theo tiêu đề…"
          className="w-full rounded-md border bg-background p-2 text-sm"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
        <Button type="submit" variant="outline">
          Tìm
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
            Xóa lọc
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
          title="Không tải được hội thoại"
          description="Kiểm tra kết nối rồi thử lại."
          onDismiss={() => void list.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={search ? "Không có hội thoại nào khớp" : "Chưa có hội thoại nào"}
          description={
            search
              ? "Thử từ khóa khác, hoặc xóa bộ lọc để xem toàn bộ danh sách."
              : "Bắt đầu chat từ extension trên bất kỳ trang đọc nào — hội thoại sẽ xuất hiện tại đây."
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
                Xóa bộ lọc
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
                  Đổi tên
                </Button>
                {conversation.page_url ? (
                  <Button variant="ghost" size="sm" asChild>
                    <a href={conversation.page_url} target="_blank" rel="noreferrer">
                      Mở trang gốc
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
                  Xóa
                </Button>
              </div>
              {openId === conversation.id ? <ConversationMessages conversationId={conversation.id} /> : null}
            </li>
          ))}
        </ul>
      )}

      {totalPages > 1 ? (
        <nav className="flex items-center justify-center gap-3" aria-label="Phân trang">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Trước
          </Button>
          <span className="text-sm text-muted-foreground">
            Trang {page}/{totalPages}
          </span>
          <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
            Sau
          </Button>
        </nav>
      ) : null}

      {/* Rename */}
      <Dialog open={renaming !== null} onOpenChange={(open) => !open && setRenaming(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Đổi tên hội thoại</DialogTitle>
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
              aria-label="Tiêu đề hội thoại"
              className="w-full rounded-md border bg-background p-2 text-sm"
              value={renameTitle}
              maxLength={255}
              onChange={(e) => setRenameTitle(e.target.value)}
              autoFocus
            />
            <DialogFooter className="mt-4">
              <Button type="button" variant="outline" onClick={() => setRenaming(null)}>
                Hủy
              </Button>
              <Button type="submit" disabled={!renameTitle.trim() || rename.isPending}>
                Lưu
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Bulk wipe — destructive scope verbatim (§4.6). */}
      <Dialog open={confirmWipe} onOpenChange={setConfirmWipe}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Xóa tất cả hội thoại?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Thao tác này xóa vĩnh viễn tất cả hội thoại trên mọi thiết bị của bạn. Lịch sử đọc không bị ảnh hưởng. Dữ
            liệu đã xóa có thể còn trong bản backup mã hóa trong thời gian lưu trữ giới hạn.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmWipe(false)}>
              Hủy
            </Button>
            <Button variant="destructive" disabled={wipe.isPending} onClick={() => wipe.mutate()}>
              Xóa tất cả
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
        <ErrorBanner title="Không tải được tin nhắn" onDismiss={() => void newest.refetch()} />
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
          Xem tin nhắn cũ hơn
        </Button>
      ) : null}
      {olderError ? (
        <p role="alert" className="text-xs text-destructive">
          Không tải được tin nhắn cũ hơn — thử lại.
        </p>
      ) : null}
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Hội thoại trống.</p>
      ) : (
        items.map((message) => (
          <div key={message.id} className="text-sm">
            <span className="font-medium">{message.sender_role === "assistant" ? "ReadHead" : "Bạn"}</span>
            <span className="ml-2 text-xs text-muted-foreground">{formatWhen(message.created_at)}</span>
            <p className="whitespace-pre-wrap">{message.content}</p>
          </div>
        ))
      )}
    </div>
  );
}

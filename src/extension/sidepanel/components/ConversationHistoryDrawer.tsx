/**
 * ConversationHistoryDrawer (FE-27, FR-HIS-01~04/10) — the Side Panel's
 * conversation history: a paginated list from `GET /conversations` (soft-
 * deleted rows never appear), search, per-row Rename (inline edit →
 * `PATCH /conversations/{id}`) and Delete (`DELETE /conversations/{id}` —
 * busy 409 keeps the row; 404 tombstoned elsewhere refreshes the list), and
 * the bulk-wipe overflow entry (FR-HIS-10, the panel's ONLY entry point —
 * the other one was the removed Options page; scope now lives on the portal).
 *
 * Selecting a row calls `onOpenConversation(item)` — the PARENT performs the
 * explicit bind (FR-SYN-08: sync never auto-attaches conversations to tabs).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { History, RefreshCw, Search, Trash2, X } from "lucide-react";
import { ApiError } from "@/shared/services/apiClient";
import {
  deleteConversationById,
  fetchConversationPage,
  renameConversationTitle,
  type ConversationHistoryItem,
} from "@/shared/services/conversationHistoryService";
import { BulkWipeDialog } from "./BulkWipeDialog";
import { isImeComposing } from "@/shared/utils/keyboard";
import { formatRelativeTime, translate, useTranslation } from "@/shared/i18n";

const PAGE_SIZE = 20;

export function formatRelativeDate(iso: string): string {
  return formatRelativeTime(iso);
}

interface EditState {
  id: string;
  title: string;
  error: string | null;
}

export function ConversationHistoryDrawer(props: {
  open: boolean;
  /** Conversation currently bound to the ACTIVE tab (if any). */
  activeConversationId: string | null;
  onClose: () => void;
  /** Parent performs the explicit bind + thread open (FR-SYN-08). */
  onOpenConversation: (item: ConversationHistoryItem) => void;
  /** The deleted row WAS the active tab's conversation — parent cleans up. */
  onActiveConversationDeleted: (conversationId: string) => void;
}) {
  const { open, activeConversationId, onClose, onOpenConversation, onActiveConversationDeleted } = props;
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<ConversationHistoryItem[] | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [wipeOpen, setWipeOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const requestRef = useRef(0);
  const wipeAnchorRef = useRef<HTMLButtonElement | null>(null);

  const loadPage = useCallback(async (targetPage: number, searchValue: string, append: boolean) => {
    const requestId = ++requestRef.current;
    if (!append) setItems(null);
    else setLoadingMore(true);
    setError(null);
    try {
      const data = await fetchConversationPage({ page: targetPage, pageSize: PAGE_SIZE, search: searchValue });
      if (requestRef.current !== requestId) return; // stale (search changed mid-flight)
      setItems((prev) => (append && prev ? [...prev, ...data.items] : data.items));
      setPage(data.page);
      setTotalPages(data.total_pages);
    } catch (err) {
      if (requestRef.current !== requestId) return;
      if (append) return; // older "load more" failure is non-fatal
      setError(err instanceof Error ? err.message : translate("sidepanel.history.loadFailed"));
    } finally {
      if (append) setLoadingMore(false);
    }
  }, []);

  // Debounced search + (re)load on open.
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => void loadPage(1, search, false), search ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [open, search, loadPage]);

  const refresh = useCallback(() => {
    void loadPage(1, search, false);
  }, [loadPage, search]);

  const startRename = (item: ConversationHistoryItem): void => {
    setNotice(null);
    setEdit({ id: item.id, title: item.title, error: null });
  };

  const saveRename = (): void => {
    if (!edit) return;
    const title = edit.title.trim();
    if (title.length < 1 || title.length > 255) {
      setEdit({ ...edit, error: translate("sidepanel.history.titleLength") });
      return;
    }
    void (async () => {
      try {
        const updated = await renameConversationTitle(edit.id, title);
        setItems((prev) =>
          prev?.map((item) =>
            item.id === edit.id ? { ...item, title: updated.title, version: updated.version } : item,
          ) ?? null,
        );
        setEdit(null);
      } catch (err) {
        if (err instanceof ApiError && (err.code === "CONVERSATION_NOT_FOUND" || err.status === 404)) {
          // Tombstoned by another device — refresh, the row disappears.
          setEdit(null);
          setNotice(translate("sidepanel.history.deletedElsewhere"));
          refresh();
          return;
        }
        setEdit({
          ...edit,
          error: err instanceof Error ? err.message : translate("sidepanel.history.renameFailed"),
        });
      }
    })();
  };

  const handleDelete = (item: ConversationHistoryItem): void => {
    setNotice(null);
    setDeletingId(item.id);
    void (async () => {
      try {
        await deleteConversationById(item.id);
        setItems((prev) => prev?.filter((row) => row.id !== item.id) ?? null);
        if (item.id === activeConversationId) onActiveConversationDeleted(item.id);
      } catch (err) {
        if (err instanceof ApiError && err.code === "CONVERSATION_BUSY") {
          setNotice(translate("sidepanel.history.deleteBusy"));
        } else if (err instanceof ApiError && (err.code === "CONVERSATION_NOT_FOUND" || err.status === 404)) {
          setItems((prev) => prev?.filter((row) => row.id !== item.id) ?? null);
          setNotice(translate("sidepanel.history.deletedElsewhere"));
          if (item.id === activeConversationId) onActiveConversationDeleted(item.id);
        } else {
          setNotice(err instanceof Error ? err.message : translate("sidepanel.history.deleteFailed"));
        }
      } finally {
        setDeletingId(null);
      }
    })();
  };

  if (!open) return null;

  return (
    <section
      data-rh-history-drawer=""
      aria-label={t("sidepanel.history.title")}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 40,
        display: "flex",
        flexDirection: "column",
        backgroundColor: "hsl(var(--rh-background))",
      }}
    >
      <header
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "10px 12px",
          borderBottom: "1px solid hsl(var(--rh-border))",
        }}
      >
        <History size={14} aria-hidden />
        <strong style={{ fontSize: 13 }}>{t("sidepanel.history.title")}</strong>
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            aria-label={t("sidepanel.history.refresh")}
            onClick={refresh}
            style={{
              display: "inline-flex",
              padding: 6,
              borderRadius: 8,
              border: "1px solid hsl(var(--rh-border))",
              backgroundColor: "transparent",
              color: "hsl(var(--rh-foreground))",
              cursor: "pointer",
            }}
          >
            <RefreshCw size={13} aria-hidden />
          </button>
          <button
            type="button"
            data-rh-history-close=""
            aria-label={t("sidepanel.history.close")}
            onClick={onClose}
            style={{
              display: "inline-flex",
              padding: 6,
              borderRadius: 8,
              border: "1px solid hsl(var(--rh-border))",
              backgroundColor: "transparent",
              color: "hsl(var(--rh-foreground))",
              cursor: "pointer",
            }}
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      </header>

      <div style={{ padding: "8px 12px", borderBottom: "1px solid hsl(var(--rh-border))" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Search size={12} aria-hidden style={{ color: "hsl(var(--rh-muted-foreground))" }} />
          <input
            data-rh-history-search=""
            aria-label={t("sidepanel.history.search")}
            placeholder={t("sidepanel.history.searchPlaceholder")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            style={{
              width: "100%",
              padding: "6px 8px",
              borderRadius: 8,
              border: "1px solid hsl(var(--rh-border))",
              backgroundColor: "hsl(var(--rh-card))",
              color: "hsl(var(--rh-foreground))",
              fontSize: 12,
            }}
          />
        </label>
      </div>

      <div style={{ minHeight: 0, flex: 1, overflowY: "auto", padding: "8px 12px" }}>
        {notice && (
          <p
            data-rh-history-notice=""
            role="status"
            style={{ margin: "0 0 8px", padding: "7px 9px", borderRadius: 8, border: "1px solid hsl(var(--rh-border))", fontSize: 11 }}
          >
            {notice}
          </p>
        )}
        {error ? (
          <div role="alert" style={{ fontSize: 12, color: "#dc2626" }}>
            <p style={{ margin: "0 0 8px" }}>{error}</p>
            <button type="button" onClick={refresh} style={{ fontSize: 12, cursor: "pointer" }}>
              {t("sidepanel.chat.retry")}
            </button>
          </div>
        ) : items === null ? (
          <div data-rh-history-skeleton="" role="status" aria-label={t("sidepanel.history.loading")} style={{ display: "grid", gap: 8 }}>
            <div style={{ height: 44, borderRadius: 10, backgroundColor: "hsl(var(--rh-muted))" }} />
            <div style={{ height: 44, borderRadius: 10, backgroundColor: "hsl(var(--rh-muted))" }} />
            <div style={{ height: 44, borderRadius: 10, backgroundColor: "hsl(var(--rh-muted))" }} />
          </div>
        ) : items.length === 0 ? (
          <p style={{ textAlign: "center", fontSize: 12, color: "hsl(var(--rh-muted-foreground))" }}>
            {search ? t("sidepanel.history.noMatch") : t("sidepanel.history.empty")}
          </p>
        ) : (
          <ul data-rh-history-list="" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
            {items.map((item) => {
              const isEdit = edit?.id === item.id;
              return (
                <li
                  key={item.id}
                  data-rh-history-row=""
                  data-active={item.id === activeConversationId ? "true" : undefined}
                  style={{
                    borderRadius: 10,
                    border: `1px solid ${item.id === activeConversationId ? "hsl(var(--rh-primary))" : "hsl(var(--rh-border))"}`,
                    padding: "8px 10px",
                  }}
                >
                  {isEdit ? (
                    <div>
                      <input
                        data-rh-history-rename=""
                        aria-label={t("sidepanel.history.titleInput")}
                        value={edit.title}
                        autoFocus
                        onChange={(event) => setEdit({ ...edit, title: event.target.value })}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && !isImeComposing(event)) saveRename();
                          if (event.key === "Escape") setEdit(null);
                        }}
                        style={{
                          width: "100%",
                          padding: "5px 8px",
                          borderRadius: 8,
                          border: "1px solid hsl(var(--rh-border))",
                          backgroundColor: "hsl(var(--rh-card))",
                          color: "hsl(var(--rh-foreground))",
                          fontSize: 12,
                        }}
                      />
                      {edit.error ? (
                        <p role="alert" style={{ margin: "4px 0 0", fontSize: 11, color: "#dc2626" }}>
                          {edit.error}
                        </p>
                      ) : null}
                      <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                        <button type="button" data-rh-history-rename-save="" onClick={saveRename} style={{ fontSize: 11, cursor: "pointer" }}>
                          {t("sidepanel.history.save")}
                        </button>
                        <button type="button" onClick={() => setEdit(null)} style={{ fontSize: 11, cursor: "pointer" }}>
                          {t("sidepanel.history.cancel")}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <button
                        type="button"
                        data-rh-history-open=""
                        aria-label={t("sidepanel.history.open", { title: item.title })}
                        onClick={() => onOpenConversation(item)}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          textAlign: "left",
                          backgroundColor: "transparent",
                          border: "none",
                          color: "inherit",
                          cursor: "pointer",
                          padding: 0,
                        }}
                      >
                        <span
                          style={{
                            display: "block",
                            fontSize: 12,
                            fontWeight: 500,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {item.title}
                        </span>
                        <span style={{ display: "block", marginTop: 2, fontSize: 10, color: "hsl(var(--rh-muted-foreground))" }}>
                          {item.page_title ?? item.page_url ?? t("sidepanel.history.offPage")} · {formatRelativeDate(item.updated_at)}
                        </span>
                      </button>
                      <button
                        type="button"
                        data-rh-history-rename-trigger=""
                        aria-label={t("sidepanel.history.renameLabel", { title: item.title })}
                        onClick={() => startRename(item)}
                        style={{ fontSize: 11, cursor: "pointer", border: "1px solid hsl(var(--rh-border))", borderRadius: 8, padding: "4px 8px", backgroundColor: "transparent", color: "inherit" }}
                      >
                        {t("sidepanel.history.rename")}
                      </button>
                      <button
                        type="button"
                        data-rh-history-delete=""
                        aria-label={t("sidepanel.history.deleteLabel", { title: item.title })}
                        disabled={deletingId === item.id}
                        onClick={() => handleDelete(item)}
                        style={{
                          display: "inline-flex",
                          padding: 5,
                          borderRadius: 8,
                          border: "1px solid hsl(var(--rh-border))",
                          backgroundColor: "transparent",
                          color: "#dc2626",
                          cursor: deletingId === item.id ? "wait" : "pointer",
                        }}
                      >
                        <Trash2 size={12} aria-hidden />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {items !== null && page < totalPages && (
          <button
            type="button"
            data-rh-history-load-more=""
            onClick={() => void loadPage(page + 1, search, true)}
            style={{
              marginTop: 8,
              width: "100%",
              padding: "7px 0",
              borderRadius: 8,
              border: "1px solid hsl(var(--rh-border))",
              backgroundColor: "transparent",
              color: "hsl(var(--rh-foreground))",
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            {loadingMore ? t("sidepanel.history.loadingMore") : t("sidepanel.history.loadMore")}
          </button>
        )}
      </div>

      <footer style={{ padding: "8px 12px", borderTop: "1px solid hsl(var(--rh-border))" }}>
        <button
          type="button"
          ref={wipeAnchorRef}
          data-rh-history-bulk-wipe=""
          onClick={() => setWipeOpen(true)}
          style={{
            width: "100%",
            padding: "7px 0",
            borderRadius: 8,
            border: "1px solid hsl(var(--rh-border))",
            backgroundColor: "transparent",
            color: "#dc2626",
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          {t("sidepanel.history.wipeAllEllipsis")}
        </button>
      </footer>

      <BulkWipeDialog
        open={wipeOpen}
        onClose={() => {
          setWipeOpen(false);
          wipeAnchorRef.current?.focus(); // focus returns to the opener
          refresh();
        }}
        onWiped={() => {
          // List refresh happens on close (above); the notice is the report.
          setNotice(null);
        }}
      />
    </section>
  );
}

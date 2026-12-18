/**
 * ConversationThread (FE-27) — read-only timeline of a past conversation,
 * opened from the history drawer. Messages load from
 * `GET /conversations/{id}/messages` NEWEST PAGE FIRST (`order=desc`, 50/req —
 * never a full-history download) and render chronological; scrolling to the
 * top fetches OLDER pages and prepends them with a skeleton row.
 *
 * `404 CONVERSATION_NOT_FOUND` (deleted locally or tombstoned by another
 * device while closed) closes the thread via `onNotFound` — the parent owns
 * the mid-chat cleanup for the ACTIVE tab conversation.
 */
import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { ApiError } from "@/shared/services/apiClient";
import { fetchMessagePage, type HistoryMessage } from "@/shared/services/conversationHistoryService";
import { formatDateTime, translate, useTranslation } from "@/shared/i18n";

const PAGE_SIZE = 50;

export function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : formatDateTime(date, { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
}

export function ConversationThread(props: {
  conversationId: string;
  title: string;
  onClose: () => void;
  /** 404 mid-view (deleted elsewhere) — parent refreshes the list + cleans up. */
  onNotFound: (conversationId: string) => void;
}) {
  const { conversationId, title, onClose, onNotFound } = props;
  const { t } = useTranslation();
  /** Chronological; desc-page `loadedUpTo` pages already merged. */
  const [messages, setMessages] = useState<HistoryMessage[] | null>(null);
  const [loadedPages, setLoadedPages] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  /** Monotonic guard: stale initial fetches never write state. */
  const requestRef = useRef(0);
  /** Synchronous re-entrancy guard for scroll-driven older-page loads. */
  const loadOlderRef = useRef(false);

  useEffect(() => {
    const requestId = ++requestRef.current;
    void (async () => {
      try {
        const page = await fetchMessagePage(conversationId, { page: 1, pageSize: PAGE_SIZE, order: "desc" });
        if (requestRef.current !== requestId) return;
        setMessages(page.items.slice().reverse()); // desc → chronological
        setLoadedPages(1);
        setHasMore(page.page < page.total_pages);
      } catch (err) {
        if (requestRef.current !== requestId) return;
        if (err instanceof ApiError && (err.code === "CONVERSATION_NOT_FOUND" || err.status === 404)) {
          onNotFound(conversationId);
          return;
        }
        setError(err instanceof Error ? err.message : translate("sidepanel.history.threadLoadFailed"));
      }
    })();
    // The component is mounted per conversation (parent keys it), so the
    // initial state IS the reset — no synchronous setState in the effect.
  }, [conversationId, onNotFound]);

  const loadOlder = (): void => {
    if (loadOlderRef.current || !hasMore || messages === null) return;
    loadOlderRef.current = true;
    setLoadingOlder(true);
    void (async () => {
      const scrollTopBefore = scrollRef.current?.scrollTop ?? 0;
      const heightBefore = scrollRef.current?.scrollHeight ?? 0;
      try {
        const page = await fetchMessagePage(conversationId, {
          page: loadedPages + 1,
          pageSize: PAGE_SIZE,
          order: "desc",
        });
        if (page.page !== loadedPages + 1) return; // state moved on — drop
        setMessages((prev) => (prev ? [...page.items.slice().reverse(), ...prev] : prev));
        setLoadedPages(page.page);
        setHasMore(page.page < page.total_pages);
        // Keep the viewport anchored on the SAME message, not the top.
        const anchor = () => {
          const el = scrollRef.current;
          if (el) el.scrollTop = el.scrollHeight - heightBefore + scrollTopBefore;
        };
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(anchor);
        else anchor();
      } catch (err) {
        if (err instanceof ApiError && (err.code === "CONVERSATION_NOT_FOUND" || err.status === 404)) {
          onNotFound(conversationId);
          return;
        }
        setError(err instanceof Error ? err.message : translate("sidepanel.history.olderLoadFailed"));
      } finally {
        loadOlderRef.current = false;
        setLoadingOlder(false);
      }
    })();
  };

  return (
    <section
      data-rh-thread=""
      aria-label={t("sidepanel.history.threadLabel", { title })}
      style={{ display: "flex", minHeight: 0, flex: 1, flexDirection: "column" }}
    >
      <header
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "8px 12px",
          borderBottom: "1px solid hsl(var(--rh-border))",
        }}
      >
        <button
          type="button"
          data-rh-thread-back=""
          aria-label={t("sidepanel.history.backToList")}
          onClick={onClose}
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 6,
            borderRadius: 8,
            border: "1px solid hsl(var(--rh-border))",
            backgroundColor: "transparent",
            color: "hsl(var(--rh-foreground))",
            cursor: "pointer",
          }}
        >
          <ArrowLeft size={14} aria-hidden />
        </button>
        <strong style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {title}
        </strong>
        <span style={{ marginLeft: "auto", fontSize: 10, color: "hsl(var(--rh-muted-foreground))" }}>
          {t("sidepanel.history.readOnly")}
        </span>
      </header>

      <div
        ref={scrollRef}
        data-rh-thread-scroll=""
        onScroll={(event) => {
          if ((event.currentTarget as HTMLDivElement).scrollTop <= 24) loadOlder();
        }}
        style={{ minHeight: 0, flex: 1, overflowY: "auto", padding: "12px 12px 16px" }}
      >
        {loadingOlder && (
          <div data-rh-thread-older-skeleton="" role="status" aria-label={t("sidepanel.history.loadingOlder")} style={{ textAlign: "center", padding: 8 }}>
            <div
              style={{
                height: 10,
                width: "60%",
                margin: "0 auto",
                borderRadius: 999,
                backgroundColor: "hsl(var(--rh-muted))",
                animation: "rh-chip-in 1s ease-in-out infinite alternate",
              }}
            />
          </div>
        )}
        {!hasMore && messages !== null && messages.length > 0 && (
          <p style={{ textAlign: "center", fontSize: 10, color: "hsl(var(--rh-muted-foreground))" }}>
            {t("sidepanel.history.threadStart")}
          </p>
        )}

        {messages === null && !error ? (
          <div data-rh-thread-skeleton="" role="status" aria-label={t("sidepanel.history.loadingThread")} style={{ display: "grid", gap: 8 }}>
            <div style={{ height: 34, width: "70%", borderRadius: 10, backgroundColor: "hsl(var(--rh-muted))" }} />
            <div style={{ height: 34, width: "60%", marginLeft: "auto", borderRadius: 10, backgroundColor: "hsl(var(--rh-muted))" }} />
            <div style={{ height: 34, width: "75%", borderRadius: 10, backgroundColor: "hsl(var(--rh-muted))" }} />
          </div>
        ) : error ? (
          <p role="alert" style={{ fontSize: 12, color: "#dc2626" }}>
            {error}
          </p>
        ) : (messages ?? []).length === 0 ? (
          <p style={{ textAlign: "center", fontSize: 12, color: "hsl(var(--rh-muted-foreground))" }}>
            {t("sidepanel.history.threadEmpty")}
          </p>
        ) : (
          <ol data-rh-thread-messages="" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
            {(messages ?? []).map((message) => {
              const isUser = message.sender_role === "user";
              return (
                <li
                  key={message.id}
                  data-rh-thread-message={isUser ? "user" : "assistant"}
                  style={{ display: "flex", justifyContent: isUser ? "flex-end" : "flex-start" }}
                >
                  <div
                    style={{
                      maxWidth: "85%",
                      padding: "7px 10px",
                      borderRadius: 10,
                      border: "1px solid hsl(var(--rh-border))",
                      backgroundColor: isUser ? "hsl(var(--rh-primary) / 0.12)" : "hsl(var(--rh-card))",
                      fontSize: 12,
                      lineHeight: 1.5,
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                    }}
                  >
                    {message.content}
                    <div style={{ marginTop: 4, fontSize: 9, color: "hsl(var(--rh-muted-foreground))" }}>
                      {formatMessageTime(message.created_at)}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
}

import { lazy, Suspense, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  Bookmark,
  Check,
  ChevronRight,
  MessageCircle,
  Pencil,
  Search,
  Trash2,
} from "lucide-react";
import { api, ApiError } from "@/shared/services/apiClient";
import { useRefreshResources, useResource } from "@/shared/hooks/useResource";
import type {
  Conversation,
  Highlight,
  HighlightColor,
  Message,
  PageData,
  ReadingVisit,
} from "@/shared/types/api/library";
import { Button } from "./ui/button";
import { ConfirmDialog } from "./ui/dialog";
import { ErrorNotice } from "./ErrorNotice";
import {
  dateLabel,
  EmptyState,
  LoadingState,
  Pagination,
  SourceLink,
  sourceHost,
} from "./FeatureUI";
import { Feedback } from "./Feedback";
import { emptyFilters, filterParams, ListFilters } from "./ListFilters";
const Markdown = lazy(() => import("./Markdown"));
interface LibraryViewProps {
  pageUrl?: string;
  selection?: string;
  privateMode: boolean;
  busy: boolean;
  onResume: (conversation: Conversation) => Promise<void>;
  initialTab?: "conversations" | "highlights";
}
export function LibraryView({
  pageUrl,
  selection,
  privateMode,
  busy,
  onResume,
  initialTab = "conversations",
}: LibraryViewProps) {
  const [tab, setTab] = useState<"conversations" | "articles" | "highlights">(
    initialTab,
  );
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [draftSearch, setDraftSearch] = useState("");
  const [onlyPage, setOnlyPage] = useState(false);
  const [filters, setFilters] = useState(emptyFilters);
  const [detail, setDetail] = useState<Conversation | null>(null);
  const [messagePage, setMessagePage] = useState(1);
  const [rename, setRename] = useState<Conversation | null>(null);
  const [title, setTitle] = useState("");
  const [highlight, setHighlight] = useState<Highlight | "new" | null>(
    initialTab === "highlights" && selection ? "new" : null,
  );
  const [createSource, setCreateSource] = useState({
    url: pageUrl,
    text: selection,
  });
  const [note, setNote] = useState("");
  const [color, setColor] = useState<HighlightColor>("yellow");
  const [confirmation, setConfirmation] = useState<{
    title: string;
    description: string;
    path: string;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const refresh = useRefreshResources();
  const query = `page=${page}&page_size=12`;
  const conversations = useResource<PageData<Conversation>>(
    `/conversations?${query}&search=${encodeURIComponent(search)}`,
    tab === "conversations",
  );
  const articles = useResource<PageData<ReadingVisit>>(
    `/reading/history?${query}&search=${encodeURIComponent(search)}${filterParams(filters)}`,
    tab === "articles",
  );
  const highlights = useResource<PageData<Highlight>>(
    `/reading/highlights?${query}${onlyPage && pageUrl ? `&page_url=${encodeURIComponent(pageUrl)}` : ""}`,
    tab === "highlights",
  );
  const messages = useResource<PageData<Message>>(
    `/conversations/${detail?.id}/messages?page=${messagePage}&page_size=30&order=asc`,
    Boolean(detail),
  );
  const mutation = useMutation({
    mutationFn: async ({
      path,
      method,
      json,
      sync,
    }: {
      path: string;
      method: string;
      json?: unknown;
      sync?: {
        entity_type: "conversation" | "highlight";
        entity_id: string;
        base_version: number;
      };
    }) =>
      sync
        ? api("/sync/push", {
            method: "POST",
            json: { mutations: [{ ...sync, action: "update", payload: json }] },
          })
        : api(path, { method, json }),
    onSuccess: (result) => {
      const outcome = result as
        | { data?: { skipped_streaming?: number } }
        | undefined;
      setNotice(
        outcome?.data?.skipped_streaming
          ? `Đã xóa. ${outcome.data.skipped_streaming} cuộc trò chuyện đang chạy được giữ lại.`
          : "Đã cập nhật thư viện.",
      );
      setConfirmation(null);
      setHighlight(null);
      setRename(null);
      return refresh();
    },
  });
  const resume = useMutation({
    mutationFn: onResume,
    onSuccess: () => setDetail(null),
  });
  const conflict =
    mutation.error instanceof ApiError &&
    mutation.error.body.code === "SYNC_CONFLICT";
  const conflictNotice = conflict ? (
    <div className="notice notice-error">
      <div>
        Đoạn này vừa được sửa ở nơi khác. Bản nháp của bạn vẫn được giữ. Sao
        chép nội dung cần giữ trước khi tải lại.
        <button
          type="button"
          className="text-link block mt-2"
          onClick={() => {
            setHighlight(null);
            setRename(null);
            mutation.reset();
            void refresh();
            setNotice(
              "Đã tải lại thư viện. Mở mục cần chỉnh sửa để xem bản mới nhất.",
            );
          }}
        >
          Đóng & tải bản mới
        </button>
      </div>
    </div>
  ) : null;
  const active =
    tab === "conversations"
      ? conversations
      : tab === "articles"
        ? articles
        : highlights;
  const chooseTab = (value: typeof tab) => {
    setTab(value);
    setPage(1);
    setSearch("");
    setDraftSearch("");
    setNotice("");
  };
  return (
    <main className="feature-page">
      <div className="feature-heading">
        <p className="eyebrow">GIỮ LẠI ĐIỀU HỮU ÍCH</p>
        <h1>Thư viện của bạn</h1>
        <p>Trở lại cuộc trò chuyện, bài đọc và những ý đáng nhớ.</p>
      </div>
      <div className="segmented" aria-label="Loại thư viện">
        {(
          [
            ["conversations", "Hội thoại"],
            ["articles", "Bài đã đọc"],
            ["highlights", "Ghi chú"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            aria-pressed={tab === value}
            onClick={() => chooseTab(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {notice && (
        <p className="notice notice-success" role="status">
          <Check size={16} />
          {notice}
        </p>
      )}
      <ErrorNotice
        error={active.error || mutation.error || resume.error}
        retry={() => void active.refetch()}
      />
      {tab !== "highlights" ? (
        <form
          className="search-field"
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(draftSearch.trim());
            setPage(1);
          }}
        >
          <Search size={16} />
          <input
            aria-label="Tìm kiếm thư viện"
            placeholder="Tìm theo tiêu đề…"
            maxLength={255}
            value={draftSearch}
            onChange={(event) => setDraftSearch(event.target.value)}
          />
          <Button variant="ghost" size="small">
            Tìm
          </Button>
        </form>
      ) : (
        <div className="list-toolbar">
          <label className="inline-check">
            <input
              type="checkbox"
              checked={onlyPage}
              disabled={!pageUrl}
              onChange={(event) => {
                setOnlyPage(event.target.checked);
                setPage(1);
              }}
            />
            Trang hiện tại
          </label>
          <Button
            size="small"
            disabled={!selection || !pageUrl}
            onClick={() => {
              setHighlight("new");
              setCreateSource({ url: pageUrl, text: selection });
              setNote("");
              setColor("yellow");
              mutation.reset();
            }}
          >
            <Bookmark size={13} />
            Lưu đoạn chọn
          </Button>
        </div>
      )}
      {tab === "articles" && (
        <ListFilters
          value={filters}
          onApply={(value) => {
            setFilters(value);
            setPage(1);
          }}
        />
      )}
      {tab === "highlights" && !selection && (
        <p className="helper mb-3">
          Chọn một đoạn trên bài viết → Hỏi AI để đưa đoạn đó vào Side Panel,
          sau đó lưu tại đây.
        </p>
      )}
      {active.isPending ? (
        <LoadingState />
      ) : active.data?.items.length === 0 ? (
        <EmptyState
          title={search ? "Chưa tìm thấy kết quả" : "Một thư viện đang chờ bạn"}
          description={
            search
              ? "Thử tìm bằng một từ khóa khác."
              : tab === "conversations"
                ? "Những cuộc trò chuyện ngoài chế độ riêng tư sẽ xuất hiện ở đây."
                : tab === "articles"
                  ? "Dùng “Lưu bài đọc” trong tab Đọc để thêm bài viết."
                  : "Lưu một đoạn văn và viết ghi chú để dễ tìm lại."
          }
        />
      ) : null}
      <div className="library-list">
        {tab === "conversations" &&
          conversations.data?.items.map((item) => (
            <article className="library-card" key={item.id}>
              <button
                className="card-open"
                onClick={() => {
                  setDetail(item);
                  setMessagePage(1);
                }}
              >
                <span className="item-icon">
                  <MessageCircle size={17} />
                </span>
                <span>
                  <strong>{item.title}</strong>
                  <small>
                    {sourceHost(item.page_url)} · {dateLabel(item.updated_at)}
                  </small>
                </span>
                <ChevronRight size={16} />
              </button>
              <div className="card-actions">
                <Button
                  variant="ghost"
                  size="small"
                  aria-label={`Đổi tên ${item.title}`}
                  onClick={() => {
                    setRename(item);
                    setTitle(item.title);
                    mutation.reset();
                  }}
                >
                  <Pencil size={13} />
                  Đổi tên
                </Button>
                <Button
                  variant="ghost"
                  size="small"
                  aria-label={`Xóa ${item.title}`}
                  onClick={() =>
                    setConfirmation({
                      title: "Xóa cuộc trò chuyện?",
                      description:
                        "Toàn bộ tin nhắn của cuộc trò chuyện này sẽ bị xóa.",
                      path: `/conversations/${item.id}`,
                    })
                  }
                >
                  <Trash2 size={13} />
                </Button>
              </div>
            </article>
          ))}
        {tab === "articles" &&
          articles.data?.items.map((item) => (
            <article className="library-card article-card" key={item.id}>
              <SourceLink url={item.page_url}>
                {item.page_title || sourceHost(item.page_url)}
              </SourceLink>
              <p className="helper mt-2">
                {dateLabel(item.visited_at)} ·{" "}
                {Math.round(item.reading_time_seconds / 60)} phút đọc
              </p>
              {item.cached_summary && (
                <details>
                  <summary>Tóm tắt đã lưu</summary>
                  <p className="saved-summary">{item.cached_summary}</p>
                </details>
              )}
            </article>
          ))}
        {tab === "highlights" &&
          highlights.data?.items.map((item) => (
            <article
              className={`library-card highlight-card highlight-${item.color}`}
              key={item.id}
            >
              <blockquote>{item.highlighted_text}</blockquote>
              {item.user_note && (
                <p className="highlight-note">{item.user_note}</p>
              )}
              <div className="card-meta">
                <SourceLink url={item.page_url} />
                <div className="flex">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Sửa ghi chú"
                    onClick={() => {
                      setHighlight(item);
                      setNote(item.user_note || "");
                      setColor(item.color);
                      mutation.reset();
                    }}
                  >
                    <Pencil size={14} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Xóa ghi chú"
                    onClick={() =>
                      setConfirmation({
                        title: "Xóa đoạn đã lưu?",
                        description:
                          "Đoạn trích và ghi chú đi kèm sẽ bị xóa khỏi thư viện.",
                        path: `/reading/highlights/${item.id}`,
                      })
                    }
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              </div>
            </article>
          ))}
      </div>
      {active.data && (
        <Pagination
          page={page}
          pages={active.data.total_pages}
          total={active.data.total}
          onPage={setPage}
        />
      )}
      {active.data && active.data.total > 0 && tab !== "highlights" && (
        <Button
          className="mt-4"
          variant="ghost"
          size="small"
          onClick={() =>
            setConfirmation({
              title:
                tab === "articles"
                  ? "Xóa toàn bộ lịch sử đọc?"
                  : "Xóa tất cả hội thoại?",
              description:
                tab === "articles"
                  ? "Lịch sử bài đọc sẽ bị xóa và địa chỉ nguồn trong hội thoại sẽ được ẩn. Ghi chú vẫn được giữ."
                  : "Các hội thoại đang nhận phản hồi được giữ lại. Những hội thoại khác và tin nhắn sẽ bị xóa.",
              path: tab === "articles" ? "/reading/history" : "/conversations",
            })
          }
        >
          <Trash2 size={13} />
          {tab === "articles" ? "Xóa lịch sử đọc" : "Xóa tất cả hội thoại"}
        </Button>
      )}
      <ConfirmDialog
        open={Boolean(detail)}
        onOpenChange={(open) => {
          if (!open) setDetail(null);
        }}
        title={detail?.title || "Cuộc trò chuyện"}
        description="Xem lại nội dung đã lưu. Mở đúng bài viết để tiếp tục trò chuyện."
      >
        <SourceLink url={detail?.page_url || null} />
        <ErrorNotice error={messages.error || resume.error} />
        {messages.isPending ? (
          <LoadingState />
        ) : messages.data?.items.length === 0 ? (
          <EmptyState
            title="Chưa có tin nhắn"
            description="Cuộc trò chuyện này chưa lưu nội dung."
          />
        ) : (
          messages.data?.items.map((item) => (
            <article className={`turn turn-${item.sender_role}`} key={item.id}>
              <p className="turn-label">
                {item.sender_role === "user" ? "Bạn" : "ReadHead"}
              </p>
              <Suspense fallback={<p>{item.content}</p>}>
                <Markdown text={item.content} />
              </Suspense>
              {item.sender_role === "assistant" && (
                <Feedback messageId={item.id} />
              )}
            </article>
          ))
        )}
        {messages.data && (
          <Pagination
            page={messagePage}
            pages={messages.data.total_pages}
            total={messages.data.total}
            onPage={setMessagePage}
          />
        )}
        <Button
          className="w-full mt-4"
          disabled={
            busy ||
            privateMode ||
            !detail?.page_url ||
            detail.page_url !== pageUrl ||
            resume.isPending
          }
          onClick={() => detail && resume.mutate(detail)}
        >
          {resume.isPending ? "Đang mở…" : "Tiếp tục ở tab hiện tại"}
        </Button>
        {privateMode && (
          <p className="helper mt-2">
            Tắt chế độ riêng tư để tiếp tục hội thoại đã lưu.
          </p>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={Boolean(rename)}
        onOpenChange={(open) => {
          if (!open) setRename(null);
        }}
        title="Đổi tên hội thoại"
        description="Đặt tên ngắn gọn để tìm lại dễ hơn."
      >
        <form
          className="form-stack mt-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (rename)
              mutation.mutate({
                path: `/conversations/${rename.id}`,
                method: "PATCH",
                json: { title: title.trim() },
                sync: {
                  entity_type: "conversation",
                  entity_id: rename.id,
                  base_version: rename.version,
                },
              });
          }}
        >
          <label htmlFor="conversation-title">Tên hội thoại</label>
          {conflictNotice}
          <input
            id="conversation-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            required
            maxLength={255}
          />
          <ErrorNotice error={mutation.error} />
          <Button disabled={!title.trim() || mutation.isPending}>
            Lưu tên mới
          </Button>
        </form>
      </ConfirmDialog>
      <ConfirmDialog
        open={Boolean(highlight)}
        onOpenChange={(open) => {
          if (!open) setHighlight(null);
        }}
        title={highlight === "new" ? "Lưu một ý đáng nhớ" : "Chỉnh sửa ghi chú"}
        description="Ghi chú được lưu khi bạn chủ động chọn lưu, kể cả trong chế độ riêng tư."
      >
        <form
          className="form-stack mt-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!highlight) return;
            mutation.mutate({
              path:
                highlight === "new"
                  ? "/reading/highlights"
                  : `/reading/highlights/${highlight.id}`,
              method: highlight === "new" ? "POST" : "PATCH",
              ...(highlight === "new"
                ? {}
                : {
                    sync: {
                      entity_type: "highlight" as const,
                      entity_id: highlight.id,
                      base_version: highlight.version,
                    },
                  }),
              json: {
                user_note: note.trim() || null,
                color,
                ...(highlight === "new"
                  ? {
                      page_url: createSource.url,
                      highlighted_text: createSource.text,
                    }
                  : {}),
              },
            });
          }}
        >
          <blockquote className={`highlight-preview highlight-${color}`}>
            {highlight === "new"
              ? createSource.text
              : highlight?.highlighted_text}
          </blockquote>
          <label htmlFor="highlight-note">Ghi chú của bạn</label>
          {conflictNotice}
          <textarea
            id="highlight-note"
            rows={3}
            maxLength={10000}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Điều gì làm bạn chú ý?"
          />
          <fieldset className="color-picker">
            <legend>Màu đánh dấu</legend>
            {(["yellow", "green", "blue", "pink"] as const).map((value) => (
              <label className={`color-swatch highlight-${value}`} key={value}>
                <input
                  type="radio"
                  name="highlight-color"
                  value={value}
                  checked={color === value}
                  onChange={() => setColor(value)}
                  aria-label={
                    {
                      yellow: "Vàng",
                      green: "Xanh lá",
                      blue: "Xanh dương",
                      pink: "Hồng",
                    }[value]
                  }
                />
              </label>
            ))}
          </fieldset>
          <ErrorNotice error={mutation.error} />
          <Button disabled={mutation.isPending}>Lưu ghi chú</Button>
        </form>
      </ConfirmDialog>
      <ConfirmDialog
        open={Boolean(confirmation)}
        onOpenChange={(open) => {
          if (!open) setConfirmation(null);
        }}
        title={confirmation?.title || "Xác nhận"}
        description={confirmation?.description || ""}
      >
        <ErrorNotice error={mutation.error} />
        <div className="dialog-actions">
          <Button variant="outline" onClick={() => setConfirmation(null)}>
            Hủy
          </Button>
          <Button
            variant="destructive"
            disabled={mutation.isPending}
            onClick={() =>
              confirmation &&
              mutation.mutate({ path: confirmation.path, method: "DELETE" })
            }
          >
            Xác nhận xóa
          </Button>
        </div>
      </ConfirmDialog>
    </main>
  );
}

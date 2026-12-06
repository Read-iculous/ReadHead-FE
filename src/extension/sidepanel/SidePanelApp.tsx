import { translate as t, useInterfaceLanguage } from "@/shared/i18n";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  BookOpen,
  ChevronDown,
  Copy,
  FileText,
  Globe,
  Languages,
  MessageCircle,
  Plus,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  X,
  Library,
  GraduationCap,
  ChartNoAxesCombined,
} from "lucide-react";
import { AppProvider } from "@/shared/components/AppProvider";
import { Button } from "@/shared/components/ui/button";
import { ConfirmDialog } from "@/shared/components/ui/dialog";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { useAccount } from "@/shared/hooks/useAccount";
import { useReadingWorkspace } from "@/shared/hooks/useReadingWorkspace";
import { openOptions, revealCitation } from "@/shared/services/extension";
import type { TabContext } from "@/shared/types/messages";
import type { Citation, Task } from "@/shared/types/api";
import { LibraryView } from "@/shared/components/LibraryView";
import { QuizView } from "@/shared/components/QuizView";
import { InsightsView } from "@/shared/components/InsightsView";
import { Feedback } from "@/shared/components/Feedback";
import { ReadingActions } from "@/shared/components/ReadingActions";
const Markdown = lazy(() => import("@/shared/components/Markdown"));
function Workspace() {
  useInterfaceLanguage();
  const { user, settings, keys } = useAccount();
  const workspace = useReadingWorkspace(settings.data);
  const [view, setView] = useState("read");
  const [citationPreview, setCitationPreview] = useState<
    (Citation & { context?: TabContext }) | null
  >(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [libraryTab, setLibraryTab] = useState<"conversations" | "highlights">(
    "conversations",
  );
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (workspace.space?.intent === "highlight") {
      setLibraryTab("highlights");
      setView("library");
      workspace.edit({ intent: undefined });
    }
  }, [workspace.space?.intent, workspace]);
  const follow = useRef(true);
  useEffect(() => {
    const scroll = () => {
      follow.current =
        document.documentElement.scrollHeight -
          window.scrollY -
          window.innerHeight <
        180;
    };
    window.addEventListener("scroll", scroll, { passive: true });
    return () => window.removeEventListener("scroll", scroll);
  }, []);
  useEffect(() => {
    if (follow.current && view === "read")
      end.current?.scrollIntoView({ behavior: "auto", block: "end" });
  }, [workspace.space?.turns, view]);
  const activeKey = keys.data?.some(
    (item) =>
      item.provider === settings.data?.default_provider && item.is_active,
  );
  const hasText = Boolean(
    workspace.space?.page?.text || workspace.space?.selection,
  );
  return (
    <>
      <nav className="workspace-nav" aria-label={t("Không gian đọc")}>
        {[
          { id: "read", label: t("Đọc"), icon: BookOpen },
          { id: "library", label: t("Thư viện"), icon: Library },
          { id: "quiz", label: "Quiz", icon: GraduationCap },
          { id: "insights", label: t("Tiến độ"), icon: ChartNoAxesCombined },
        ].map((item) => (
          <button
            key={item.id}
            aria-current={view === item.id ? "page" : undefined}
            onClick={() => {
              setLibraryTab("conversations");
              setView(item.id);
            }}
          >
            <item.icon size={18} strokeWidth={1.7} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
      <div className="reader-surface" hidden={view !== "read"}>
        <div className="workspace-toolbar">
          <div>
            <span className="status-dot" />
            <span>
              {settings.data?.privacy_mode_enabled
                ? t("Chế độ riêng tư")
                : t("Sẵn sàng đọc cùng bạn")}
            </span>
          </div>
          <div className="flex">
            <Button
              variant="ghost"
              size="icon"
              onClick={workspace.newConversation}
              disabled={workspace.busy || workspace.loading}
              aria-label={t("Cuộc trò chuyện mới")}
              title={t("Cuộc trò chuyện mới")}
            >
              <Plus size={17} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={openOptions}
              aria-label={t("Mở cài đặt")}
            >
              <Settings2 size={17} />
            </Button>
          </div>
        </div>
        <main className="workspace-main">
          <section className="source-card" aria-label={t("Nguồn đang đọc")}>
            <div className="source-icon">
              <FileText size={20} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="eyebrow">
                {t("TRANG ĐANG ĐỌC")}{" "}
                {workspace.context?.frameId ? " · iframe" : ""}
              </p>
              <h2 className="truncate">
                {workspace.context?.title || t("Mở một bài viết để bắt đầu")}
              </h2>
              <p className="muted text-xs truncate flex items-center gap-1 mt-1">
                <Globe size={11} />
                {workspace.context
                  ? new URL(workspace.context.url).hostname
                  : "HTTP / HTTPS"}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => void workspace.readPage()}
              disabled={!workspace.context || workspace.loading}
              aria-label={t("Đọc lại trang")}
              title={t("Đọc nội dung trang")}
            >
              <RefreshCw
                size={15}
                className={workspace.loading ? "animate-spin" : ""}
              />
            </Button>
          </section>
          <ErrorNotice
            error={
              user.error || settings.error || keys.error || workspace.error
            }
          />
          {workspace.context &&
            !workspace.space?.page &&
            !workspace.space?.selection && (
              <Button
                variant="outline"
                onClick={() => void workspace.readPage()}
                disabled={workspace.loading}
                className="w-full mt-3"
              >
                <BookOpen size={15} />
                {workspace.loading
                  ? t("Đang đọc trang…")
                  : t("Đọc nội dung trang này")}
              </Button>
            )}
          {workspace.space?.page?.truncated && (
            <p className="helper mt-2">
              {t("Bài dài đã được rút gọn về 100 KB trước khi gửi.")}
            </p>
          )}
          {workspace.recovery && (
            <p className="notice" role="status">
              {t(workspace.recovery)}
            </p>
          )}
          <ReadingActions
            sourceKey={workspace.key}
            context={workspace.context}
            visible={view === "read"}
            page={workspace.space?.page}
            selection={workspace.space?.selection}
            privateMode={Boolean(
              !settings.data || settings.data.privacy_mode_enabled,
            )}
            onHighlights={() => {
              setLibraryTab("highlights");
              setView("library");
            }}
          />
          {!activeKey && settings.data && (
            <div className="notice mt-3">
              <ShieldCheck size={18} className="shrink-0" />
              <div>
                {t("Thêm API key và chọn model để bắt đầu.")}
                <button className="text-link block mt-1" onClick={openOptions}>
                  {t("Mở kho API key →")}
                </button>
              </div>
            </div>
          )}
          <div className="chat-timeline">
            {!workspace.space?.turns.length ? (
              <section className="welcome">
                <div className="welcome-icon">
                  <Sparkles size={27} strokeWidth={1.5} />
                </div>
                <p className="eyebrow">
                  {t("CHÀO")}{" "}
                  {user.data?.full_name
                    ?.split(" ")
                    .at(-1)
                    ?.toLocaleUpperCase("vi") || t("BẠN")}
                </p>
                <h1>
                  {t("Cùng hiểu rõ")}
                  <br />
                  {t("bài đọc này.")}
                </h1>
                <p className="muted">
                  {t("Chọn một đoạn trên trang hoặc đặt câu hỏi.")}
                  <br />
                  {t("ReadHead sẽ đọc cùng bạn.")}
                </p>
                <div className="suggestion-grid">
                  {(
                    [
                      {
                        task: "explain",
                        icon: Sparkles,
                        label: t("Giải thích dễ hiểu"),
                        description: t("Làm rõ một khái niệm khó"),
                      },
                      {
                        task: "summarize",
                        icon: FileText,
                        label: t("Tóm tắt ý chính"),
                        description: t("Nắm bắt nội dung cốt lõi"),
                      },
                      {
                        task: "translate",
                        icon: Languages,
                        label: t("Dịch theo ngữ cảnh"),
                        description: t("Hiểu cả ý nghĩa của thuật ngữ"),
                      },
                    ] as const
                  ).map((item) => (
                    <button
                      className="suggestion"
                      key={item.task}
                      onClick={() => workspace.edit({ task: item.task })}
                    >
                      <span className="suggestion-icon">
                        <item.icon size={17} />
                      </span>
                      <span>
                        <strong>{item.label}</strong>
                        <small>{item.description}</small>
                      </span>
                      <span className="suggestion-arrow">↗</span>
                    </button>
                  ))}
                </div>
              </section>
            ) : (
              workspace.space.turns.map((turn) => (
                <article key={turn.id} className={`turn turn-${turn.role}`}>
                  <div className="turn-label">
                    {turn.role === "user" ? (
                      <>
                        <MessageCircle size={13} />
                        {t("Bạn")}
                      </>
                    ) : (
                      <>
                        <Sparkles size={13} />
                        ReadHead
                        {turn.status === "streaming" && (
                          <span className="typing-dots">•••</span>
                        )}
                      </>
                    )}
                  </div>
                  {turn.text ? (
                    <Suspense
                      fallback={
                        <p className="whitespace-pre-wrap">{turn.text}</p>
                      }
                    >
                      <Markdown text={turn.text} />
                    </Suspense>
                  ) : turn.status === "streaming" ? (
                    <p className="muted text-sm" role="status">
                      {t("Đang đọc và suy nghĩ…")}
                    </p>
                  ) : null}
                  {turn.citations.length > 0 && (
                    <div className="citation-list">
                      {turn.citations.map((citation) => (
                        <button
                          key={citation.source_id}
                          title={citation.text_snippet}
                          className="citation"
                          onClick={() =>
                            setCitationPreview({
                              ...citation,
                              context: workspace.context || undefined,
                            })
                          }
                        >
                          <FileText size={11} />
                          {citation.source_id}
                        </button>
                      ))}
                    </div>
                  )}
                  {turn.meta?.grounding_notes && (
                    <p className="attribution">
                      {turn.meta.is_grounded
                        ? t("Có tham chiếu nguồn · chưa xác minh ngữ nghĩa")
                        : t("Nguồn chưa đủ để xác minh toàn bộ câu trả lời")}
                    </p>
                  )}
                  {turn.meta?.finish_reason === "length" && (
                    <p className="notice">
                      {t("Phản hồi đã bị cắt do giới hạn model.")}
                    </p>
                  )}
                  {turn.error && (
                    <p className="turn-error" role="alert">
                      {turn.error}
                    </p>
                  )}
                  {turn.role === "assistant" && turn.text && (
                    <Button
                      variant="ghost"
                      size="small"
                      onClick={() =>
                        void navigator.clipboard
                          .writeText(turn.text)
                          .then(() => setCopiedId(turn.id))
                          .catch(() =>
                            workspace.setError(
                              new Error(
                                t(
                                  "Không sao chép được. Bạn có thể chọn và sao chép nội dung trực tiếp.",
                                ),
                              ),
                            ),
                          )
                      }
                    >
                      <Copy size={12} />
                      {copiedId === turn.id ? t("Đã sao chép") : t("Sao chép")}
                    </Button>
                  )}
                  {turn.persistedMessageId &&
                    !settings.data?.privacy_mode_enabled && (
                      <Feedback messageId={turn.persistedMessageId} />
                    )}
                </article>
              ))
            )}
            <div ref={end} />
          </div>
        </main>
        <footer className="composer-area">
          {workspace.backgroundStreams > 0 && (
            <div className="background-status">
              {workspace.backgroundStreams}{" "}
              {t("phản hồi đang tiếp tục ở tab khác")}
            </div>
          )}
          {workspace.space?.selection && (
            <div className="selection-chip">
              <FileText size={13} />
              <span>{workspace.space.selection.slice(0, 100)}</span>
              <button
                onClick={() => workspace.edit({ selection: "" })}
                aria-label={t("Bỏ đoạn đã chọn")}
              >
                <X size={13} />
              </button>
            </div>
          )}
          <div className="composer">
            {workspace.space && workspace.space.draft.length > 20000 && (
              <p className="helper" role="status">
                {t("Bản nháp quá dài. Chỉ 20.000 ký tự đầu được lưu trên máy.")}
              </p>
            )}
            <textarea
              aria-label={t("Câu hỏi về bài đọc")}
              value={workspace.space?.draft || ""}
              onChange={(event) =>
                workspace.edit({ draft: event.target.value })
              }
              disabled={!workspace.context}
              placeholder={t("Bạn muốn hiểu thêm điều gì?")}
              rows={3}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  if (
                    !workspace.busy &&
                    !workspace.loading &&
                    activeKey &&
                    hasText
                  )
                    void workspace.send();
                }
              }}
            />
            <div className="composer-controls">
              <label className="task-picker">
                <Sparkles size={13} />
                <select
                  aria-label={t("Tác vụ AI")}
                  value={workspace.space?.task || "chat"}
                  onChange={(event) =>
                    workspace.edit({ task: event.target.value as Task })
                  }
                >
                  <option value="chat">{t("Hỏi AI")}</option>
                  <option value="explain">{t("Giải thích")}</option>
                  <option value="summarize">{t("Tóm tắt")}</option>
                  <option value="translate">{t("Dịch")}</option>
                </select>
                <ChevronDown size={12} />
              </label>
              {workspace.busy ? (
                <Button
                  size="icon"
                  variant="outline"
                  onClick={workspace.stop}
                  aria-label={t("Dừng phản hồi")}
                >
                  <Square size={14} fill="currentColor" />
                </Button>
              ) : (
                <Button
                  size="icon"
                  onClick={() => void workspace.send()}
                  disabled={
                    workspace.loading ||
                    !activeKey ||
                    !hasText ||
                    !settings.data
                  }
                  aria-label={t("Gửi yêu cầu")}
                >
                  <ArrowUp size={18} />
                </Button>
              )}
            </div>
          </div>
          <div className="composer-caption">
            <ShieldCheck size={11} />
            <span>
              {settings.data?.default_provider || "BYOK"} ·{" "}
              {settings.data?.default_model || t("Chọn model trong cài đặt")}
            </span>
          </div>
          <p className="helper text-center">
            {t("AI có thể mắc lỗi. Luôn đối chiếu với bài đọc.")}
          </p>
        </footer>
      </div>
      {view === "library" && (
        <LibraryView
          initialTab={libraryTab}
          pageUrl={workspace.context?.url}
          selection={workspace.space?.selection}
          privateMode={Boolean(
            !settings.data || settings.data.privacy_mode_enabled,
          )}
          busy={workspace.busy || workspace.loading}
          onResume={async (conversation) => {
            await workspace.resumeConversation(conversation);
            setView("read");
          }}
        />
      )}
      <QuizView
        workspaceKey={workspace.key}
        pageUrl={workspace.context?.url}
        page={workspace.space?.page}
        privateMode={Boolean(
          !settings.data || settings.data.privacy_mode_enabled,
        )}
        enabled={view === "quiz"}
        canGenerate={Boolean(activeKey)}
        onRead={() => void workspace.readPage()}
        loading={workspace.loading}
      />
      {view === "insights" && (
        <InsightsView
          consent={Boolean(settings.data?.personalization_consent)}
          onSettings={openOptions}
        />
      )}
      <ConfirmDialog
        open={Boolean(citationPreview)}
        onOpenChange={(open) => {
          if (!open) setCitationPreview(null);
        }}
        title={t("Đoạn tham chiếu {{source}}", {
          source: citationPreview?.source_id || "",
        })}
        description={t(
          "Trích đoạn được dùng làm nguồn tham chiếu. Tham chiếu không bảo đảm mọi thông tin trong phản hồi đã chính xác.",
        )}
      >
        <blockquote className="highlight-preview highlight-blue mt-4">
          {citationPreview?.text_snippet}
        </blockquote>
        <Button
          className="mt-3"
          disabled={!citationPreview?.context}
          onClick={() => {
            if (citationPreview?.context)
              void revealCitation(
                citationPreview.context,
                citationPreview.text_snippet,
              )
                .then(() => setCitationPreview(null))
                .catch(workspace.setError);
          }}
        >
          {t("Xem vị trí trên trang")}
        </Button>
      </ConfirmDialog>
      <ConfirmDialog
        open={Boolean(workspace.blocked)}
        onOpenChange={(open) => {
          if (!open) workspace.cancelBlocked();
        }}
        title={t("Nội dung có thể nhạy cảm")}
        description={t(
          "Phần sắp gửi có thể chứa thông tin cá nhân hoặc thông tin xác thực. Chỉ tiếp tục nếu bạn đồng ý gửi nội dung này tới nhà cung cấp AI.",
        )}
      >
        <pre className="sensitive-preview">{workspace.blocked?.preview}</pre>
        <div className="flex justify-end gap-2 mt-5">
          <Button variant="outline" onClick={workspace.cancelBlocked}>
            {t("Hủy")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => void workspace.overrideBlocked()}
          >
            {t("Xác nhận gửi một lần")}
          </Button>
        </div>
      </ConfirmDialog>
    </>
  );
}
export default function SidePanelApp() {
  useInterfaceLanguage();
  return (
    <AppProvider surface="sidepanel">
      <Workspace />
    </AppProvider>
  );
}

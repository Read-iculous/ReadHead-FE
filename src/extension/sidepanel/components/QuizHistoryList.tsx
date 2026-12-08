/**
 * QuizHistoryList (FE-13) — the active tab's past quizzes.
 *
 * Scoping is CLIENT-SIDE (contract §2.5: `GET /quiz` has only from/to/
 * domain/status server filters — no tab or page_url param): the list is
 * fetched once and filtered by matching each row's page_url/page_title
 * against the active tab context, so items from other pages never leak in.
 *
 * Rows show the score ("3/5") or "Not taken" for `is_submitted: false`.
 * Unsubmitted quizzes are NEVER retryable — clicking one opens a read-only
 * preview ("Bài này đã được tạo nhưng chưa được làm") via GET /quiz/{id}.
 */
import { useEffect, useRef, useState } from "react";
import { History, RefreshCw } from "lucide-react";
import { api } from "@/shared/services/apiClient";
import { filterHistoryForPage } from "@/shared/stores/useQuizStore";
import type { PageData } from "@/shared/types/api";
import type { QuizDetail, QuizHistoryItem } from "@/shared/types/quiz";

export function QuizHistoryList(props: {
  pageUrl: string;
  pageTitle: string | null;
  /** Open an unsubmitted quiz as a read-only preview (detail fetch). */
  onPreview: (detail: QuizDetail) => void;
}) {
  const { pageUrl, pageTitle, onPreview } = props;
  /** null = initial load in progress. */
  const [items, setItems] = useState<QuizHistoryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  /** Monotonic guard: only the LATEST request may write state. */
  const requestRef = useRef(0);

  useEffect(() => {
    const requestId = ++requestRef.current;
    void (async () => {
      try {
        const page = await api<PageData<QuizHistoryItem>>("/quiz", {
          query: { page: 1, page_size: 50, status: "all" },
        });
        if (requestRef.current !== requestId) return; // stale page fetch
        setItems(filterHistoryForPage(page.items, pageUrl, pageTitle));
        setError(null);
      } catch (err) {
        if (requestRef.current !== requestId) return;
        setError(err instanceof Error ? err.message : "Không tải được lịch sử bài kiểm tra.");
      }
    })();
  }, [pageUrl, pageTitle]);

  /** Manual refresh — setStates here are event-driven, not effect-driven. */
  const handleRefresh = (): void => {
    setRefreshing(true);
    void (async () => {
      try {
        const page = await api<PageData<QuizHistoryItem>>("/quiz", {
          query: { page: 1, page_size: 50, status: "all" },
        });
        setItems(filterHistoryForPage(page.items, pageUrl, pageTitle));
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Không tải được lịch sử bài kiểm tra.");
      } finally {
        setRefreshing(false);
      }
    })();
  };

  return (
    <div data-rh-quiz-history="" className="flex flex-col gap-2 border-t border-border pt-3">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          <History size={12} aria-hidden /> Bài kiểm tra của trang này
        </span>
        <button
          type="button"
          aria-label="Làm mới lịch sử"
          title="Làm mới lịch sử"
          onClick={handleRefresh}
          disabled={refreshing}
          className="rounded-md border border-border p-1 text-muted-foreground hover:bg-accent disabled:opacity-50"
        >
          <RefreshCw size={11} aria-hidden className={refreshing ? "animate-spin" : undefined} />
        </button>
      </div>

      {error && <p className="text-[11px] text-red-600">{error}</p>}

      {items !== null && items.length === 0 && (
        <p className="text-[11px] text-muted-foreground">Chưa có bài kiểm tra nào cho trang này.</p>
      )}

      {items !== null && items.length > 0 && (
        <ul className="flex flex-col gap-1.5" data-rh-quiz-history-items="">
          {items.map((item) => (
            <li key={item.id}>
              <QuizHistoryRow item={item} onPreview={onPreview} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function QuizHistoryRow(props: {
  item: QuizHistoryItem;
  onPreview: (detail: QuizDetail) => void;
}) {
  const { item, onPreview } = props;
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Only unsubmitted rows open the read-only preview; submitted rows are
  // informational (the BE detail carries no per-answer review after the
  // fact, so re-grading markers cannot be reconstructed client-side).
  const open = async (): Promise<void> => {
    if (item.is_submitted || previewLoading) return;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const detail = await api<QuizDetail>(`/quiz/${item.id}`);
      if (!detail.is_submitted) {
        onPreview(detail);
      } else {
        // Raced with a submit in another surface — fall back to the label.
        setPreviewError("Bài này đã được nộp.");
      }
    } catch (err) {
      // Privacy-Mode Redis TTL expiry (404) or outage → per-row hint only.
      setPreviewError(
        err instanceof Error ? err.message : "Bài kiểm tra này không còn khả dụng.",
      );
    } finally {
      setPreviewLoading(false);
    }
  };

  return (
    <div
      data-rh-quiz-history-row=""
      data-submitted={item.is_submitted || undefined}
      className={
        "flex items-center gap-2 rounded-md border border-border px-2 py-1.5 text-[11px] " +
        (item.is_submitted ? "" : "cursor-pointer hover:bg-accent")
      }
      onClick={() => void open()}
      role={item.is_submitted ? undefined : "button"}
      tabIndex={item.is_submitted ? undefined : 0}
      onKeyDown={(event) => {
        if (!item.is_submitted && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          void open();
        }
      }}
    >
      <span className="flex-1 truncate text-muted-foreground" title={item.page_title ?? item.page_url}>
        {item.page_title || item.page_url}
      </span>
      {item.is_submitted ? (
        <span
          data-rh-quiz-history-score=""
          className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-700"
        >
          {item.score}/{item.total_questions}
        </span>
      ) : (
        <span
          data-rh-quiz-history-not-taken=""
          className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-muted-foreground"
        >
          {previewLoading ? "Đang mở…" : "Chưa làm"}
        </span>
      )}
      {previewError && (
        <span className="shrink-0 text-red-600" title={previewError}>
          !
        </span>
      )}
    </div>
  );
}

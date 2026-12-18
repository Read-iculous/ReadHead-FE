/**
 * QuizHistoryList (FE-13 + owner decisions 14/12) — the active tab's past
 * quizzes.
 *
 * Scope (owner ruling 14/12, FINAL): the panel/bubble list is PAGE-SCOPED
 * ONLY — client-side filter (contract §2.5: `GET /quiz` has only from/to/
 * domain/status server filters — no tab or page_url param) matching each
 * row's page_url/page_title against the active tab context, so items from
 * other pages never leak in. The account-wide history lives in the WEB
 * PORTAL (QuizPage). An earlier same-day "Tất cả" default was superseded.
 *
 * Rows show the score ("3/5") or "Not taken" for `is_submitted: false`.
 * Both kinds open on click (owner report 14/12):
 *   - Submitted → the MARKED REVIEW: the BE detail carries selected/correct/
 *     is_correct/explanation per question (BE-22 §6.5).
 *   - Unsubmitted → read-only preview ("Bài này đã được tạo nhưng chưa được
 *     làm") — never retryable.
 */
import { useEffect, useRef, useState } from "react";
import { History, RefreshCw } from "lucide-react";
import { api } from "@/shared/services/apiClient";
import { filterHistoryForPage } from "@/shared/stores/useQuizStore";
import type { PageData } from "@/shared/types/api";
import type { QuizDetail, QuizHistoryItem } from "@/shared/types/quiz";
import { translate, useTranslation } from "@/shared/i18n";

export function QuizHistoryList(props: {
  pageUrl: string;
  pageTitle: string | null;
  /** Open an unsubmitted quiz as a read-only preview (detail fetch). */
  onPreview: (detail: QuizDetail) => void;
  /** Open a SUBMITTED quiz as the full marked review (owner report 14/12). */
  onReview: (detail: QuizDetail) => void;
}) {
  const { pageUrl, pageTitle, onPreview, onReview } = props;
  const { t } = useTranslation();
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
        setError(err instanceof Error ? err.message : translate("sidepanel.quiz.historyLoadFailed"));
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
        setError(err instanceof Error ? err.message : translate("sidepanel.quiz.historyLoadFailed"));
      } finally {
        setRefreshing(false);
      }
    })();
  };

  return (
    <div data-rh-quiz-history="" className="flex flex-col gap-2 border-t border-border pt-3">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          <History size={12} aria-hidden /> {t("sidepanel.quiz.historyTitle")}
        </span>
        <button
          type="button"
          aria-label={t("sidepanel.quiz.historyRefresh")}
          title={t("sidepanel.quiz.historyRefresh")}
          onClick={handleRefresh}
          disabled={refreshing}
          className="rounded-md border border-border p-1 text-muted-foreground hover:bg-accent disabled:opacity-50"
        >
          <RefreshCw size={11} aria-hidden className={refreshing ? "animate-spin" : undefined} />
        </button>
      </div>

      {error && <p className="text-[11px] text-red-600">{error}</p>}

      {items !== null && items.length === 0 && (
        <p className="text-[11px] text-muted-foreground">{t("sidepanel.quiz.historyEmpty")}</p>
      )}

      {items !== null && items.length > 0 && (
        <ul className="flex flex-col gap-1.5" data-rh-quiz-history-items="">
          {items.map((item) => (
            <li key={item.id}>
              <QuizHistoryRow item={item} onPreview={onPreview} onReview={onReview} />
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
  onReview: (detail: QuizDetail) => void;
}) {
  const { item, onPreview, onReview } = props;
  const { t } = useTranslation();
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Both row kinds open on click (owner report 14/12):
  //   - submitted → the full MARKED REVIEW (BE detail carries per-answer
  //     review data — the outdated FE comment claimed otherwise);
  //   - unsubmitted → read-only preview (no retake path).
  const open = async (): Promise<void> => {
    if (previewLoading) return;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const detail = await api<QuizDetail>(`/quiz/${item.id}`);
      if (detail.is_submitted) {
        onReview(detail);
      } else {
        onPreview(detail);
      }
    } catch (err) {
      // Privacy-Mode Redis TTL expiry (404) or outage → per-row hint only.
      setPreviewError(
        err instanceof Error ? err.message : translate("sidepanel.quiz.notAvailable"),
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
        // Both kinds open on click now (owner decision 14/12).
        "cursor-pointer hover:bg-accent"
      }
      onClick={() => void open()}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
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
          {previewLoading ? t("sidepanel.quiz.opening") : `${item.score}/${item.total_questions}`}
        </span>
      ) : (
        <span
          data-rh-quiz-history-not-taken=""
          className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-muted-foreground"
        >
          {previewLoading ? t("sidepanel.quiz.opening") : t("sidepanel.quiz.notTaken")}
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

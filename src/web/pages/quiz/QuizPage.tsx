/**
 * `/quiz` (§4.7, FE-38) — quiz management:
 *  - History (`GET /quiz`, paginated; `from`/`to` TOGETHER or both omitted;
 *    `status` submitted|unsubmitted|all). An un-taken quiz renders "Not
 *    taken" read-only — there is NEVER a retry button (new quizzes are
 *    generated from the page in the extension).
 *  - Review (`GET /quiz/{id}`): before submission the answer key is hidden
 *    (the BE omits it); after submission the full marked review shows.
 *    `400 QUIZ_ALREADY_SUBMITTED` renders the marked review (not an error);
 *    `404 QUIZ_NOT_FOUND` (Privacy TTL ≈ 30 phút) → "This quiz is no longer
 *    available" empty state.
 *  - Accuracy chart (`GET /quiz/stats?from&to` — both REQUIRED): days with
 *    no attempt may be omitted OR zero-entries — the chart tolerates BOTH
 *    shapes (no fabricated zero rows outside the axis). `avg_score` is a
 *    0-1 ratio, plotted as PERCENT (×100 — validation 08 BUG #6), with the
 *    `overall` block (§4.7) shown alongside when data exists.
 */
import { useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Line, LineChart, CartesianGrid, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from "recharts";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { ApiError } from "@/shared/services/apiClient";
import { formatDateTime } from "@/shared/i18n";
import type { QuizStats } from "@/shared/types/analytics";
import {
  fetchQuizDetail,
  fetchQuizHistory,
  fetchQuizStats,
  utcDate,
} from "@/web/services/webPortalService";
import type { QuizDetailView, QuizHistoryRow, QuizStatusFilter } from "@/web/types/portal";

const STATUSES: Array<{ value: QuizStatusFilter; label: string }> = [
  { value: "all", label: "Tất cả" },
  { value: "submitted", label: "Đã nộp" },
  { value: "unsubmitted", label: "Chưa nộp" },
];

function defaultFrom(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 30);
  return utcDate(d);
}

export function QuizPage(): ReactNode {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<QuizStatusFilter>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [domain, setDomain] = useState("");
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  // from > to → blocked client-side (§4.2 convention, §4.7 history filter).
  const rangeInvalid = Boolean(from && to && from > to);
  const history = useQuery({
    queryKey: ["web", "quiz-history", page, status, from, to, domain],
    queryFn: () =>
      fetchQuizHistory({
        page,
        status,
        from: from || undefined,
        to: to || undefined,
        domain: domain.trim() || undefined,
      }),
    placeholderData: keepPreviousData,
    enabled: !rangeInvalid,
  });
  const stats = useQuery({
    queryKey: ["web", "quiz-stats-range", from || defaultFrom(), to || undefined],
    // `from` and `to` are BOTH mandatory on /quiz/stats — default to the
    // trailing 30 days when the user has not picked a range.
    queryFn: () => fetchQuizStats(from || defaultFrom(), to || utcDate(new Date())),
  });

  function applyRange(nextFrom: string, nextTo: string): void {
    setRangeError(null);
    if (nextFrom && nextTo && nextFrom > nextTo) {
      setRangeError("Khoảng ngày không hợp lệ: \"Từ\" phải trước \"Đến\".");
      return;
    }
    setFrom(nextFrom);
    setTo(nextTo);
    setPage(1);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6" data-rh-quiz>
      <header>
        <h1 className="text-2xl font-bold">Quiz</h1>
        <p className="text-sm text-muted-foreground">
          Bài quiz được tạo từ extension — xem lại kết quả và tiến độ tại đây.
        </p>
      </header>

      <AccuracyChart stats={stats} />

      <section className="space-y-3" aria-label="Lịch sử quiz">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">
            Từ
            <input
              type="date"
              className="mt-1 block rounded-md border bg-background p-2 text-sm"
              value={from}
              onChange={(e) => applyRange(e.target.value, to)}
            />
          </label>
          <label className="text-sm">
            Đến
            <input
              type="date"
              className="mt-1 block rounded-md border bg-background p-2 text-sm"
              value={to}
              onChange={(e) => applyRange(from, e.target.value)}
            />
          </label>
          <label className="text-sm">
            Trạng thái
            <select
              aria-label="Lọc theo trạng thái"
              className="mt-1 block rounded-md border bg-background p-2 text-sm"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as QuizStatusFilter);
                setPage(1);
              }}
            >
              {STATUSES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Domain
            <input
              type="text"
              aria-label="Lọc theo domain"
              placeholder="ví dụ: wikipedia.org"
              className="mt-1 block rounded-md border bg-background p-2 text-sm"
              value={domain}
              onChange={(e) => {
                setDomain(e.target.value);
                setPage(1);
              }}
            />
          </label>
          {from || to || domain ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setFrom("");
                setTo("");
                setDomain("");
                setRangeError(null);
                setPage(1);
              }}
            >
              Xóa lọc
            </Button>
          ) : null}
        </div>
        {rangeError ? (
          <p className="text-sm text-destructive" role="alert">
            {rangeError}
          </p>
        ) : null}

        {history.isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : history.isError ? (
          <ErrorBanner title="Không tải được lịch sử quiz" onDismiss={() => void history.refetch()} />
        ) : (history.data?.items ?? []).length === 0 ? (
          <EmptyState
            title="Chưa có quiz nào"
            description="Tạo bài quiz từ bất kỳ trang đọc nào trong extension — kết quả sẽ xuất hiện tại đây."
          />
        ) : (
          <ul className="space-y-2">
            {(history.data?.items ?? []).map((row) => (
              <QuizRow
                key={row.id}
                row={row}
                expanded={openId === row.id}
                onToggle={() => setOpenId(openId === row.id ? null : row.id)}
              />
            ))}
          </ul>
        )}

        {(history.data?.total_pages ?? 1) > 1 ? (
          <nav className="flex items-center justify-center gap-3" aria-label="Phân trang">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Trước
            </Button>
            <span className="text-sm text-muted-foreground">
              Trang {page}/{history.data?.total_pages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= (history.data?.total_pages ?? 1)}
              onClick={() => setPage((p) => p + 1)}
            >
              Sau
            </Button>
          </nav>
        ) : null}
      </section>
    </div>
  );
}

function QuizRow({ row, expanded, onToggle }: { row: QuizHistoryRow; expanded: boolean; onToggle: () => void }): ReactNode {
  return (
    <li className="rounded-md border p-3" data-rh-quiz-row={row.id}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="text-left text-sm font-medium hover:underline" onClick={onToggle}>
          {row.page_title || row.page_url}
        </button>
        {row.is_submitted ? (
          row.score !== null ? (
            <Badge>
              {row.score}/{row.total_questions} đúng
            </Badge>
          ) : null
        ) : (
          <Badge variant="outline">Chưa làm</Badge>
        )}
        <span className="ml-auto text-xs text-muted-foreground">{formatDateTime(row.created_at)}</span>
      </div>
      {expanded ? <QuizDetail quizId={row.id} isSubmitted={row.is_submitted} /> : null}
    </li>
  );
}

function QuizDetail({ quizId, isSubmitted }: { quizId: string; isSubmitted: boolean }): ReactNode {
  const detail = useQuery({
    queryKey: ["web", "quiz-detail", quizId],
    queryFn: () => fetchQuizDetail(quizId),
    retry: (failureCount, error) => !(error instanceof ApiError) && failureCount < 2,
  });

  if (detail.isLoading) return <Skeleton className="mt-3 h-24 w-full" />;
  if (detail.isError) {
    const error = detail.error;
    if (error instanceof ApiError && (error.status === 404 || error.code === "QUIZ_NOT_FOUND")) {
      // Privacy TTL expiry — the quiz is gone from Redis; show the neutral
      // empty state (never a generic error banner).
      return (
        <p className="mt-3 rounded-md bg-muted p-3 text-sm text-muted-foreground" data-rh-quiz-unavailable>
          Bài quiz này không còn khả dụng.
        </p>
      );
    }
    if (error instanceof ApiError && error.status === 400 && error.code === "QUIZ_ALREADY_SUBMITTED") {
      // Marked review exists server-side even though the row metadata was
      // stale — surface the review, not an error.
      return <p className="mt-3 text-sm text-muted-foreground">Bài này đã nộp trước đó.</p>;
    }
    return (
      <div className="mt-3">
        <ErrorBanner title="Không tải được bài quiz" onDismiss={() => void detail.refetch()} />
      </div>
    );
  }

  const data = detail.data as QuizDetailView;
  if (!data.is_submitted && !isSubmitted) {
    return (
      <p className="mt-3 rounded-md bg-muted p-3 text-sm text-muted-foreground" data-rh-quiz-not-taken>
        Bạn chưa làm bài này — không xem trước đáp án. Tạo bài mới từ trang trong extension nếu muốn luyện lại.
      </p>
    );
  }

  return (
    <ol className="mt-3 space-y-3">
      {data.questions.map((question, index) => {
        const graded = question.is_correct !== undefined;
        return (
          <li key={question.question_id} className="rounded-md bg-muted/40 p-3 text-sm">
            <p className="font-medium">
              {index + 1}. {question.question_text}
              {graded ? (
                <Badge variant={question.is_correct ? "default" : "outline"} className="ml-2">
                  {question.is_correct ? "Đúng" : "Sai"}
                </Badge>
              ) : null}
            </p>
            <ul className="mt-1 space-y-1">
              {question.options.map((option, optionIndex) => {
                const selected = question.selected_option === optionIndex;
                const correct = question.correct_option === optionIndex;
                return (
                  <li
                    key={optionIndex}
                    className={
                      correct
                        ? "font-medium text-success"
                        : selected
                          ? "text-destructive"
                          : "text-muted-foreground"
                    }
                  >
                    {selected ? "▸ " : ""}
                    {option}
                    {correct ? " ✓" : ""}
                  </li>
                );
              })}
            </ul>
            {question.explanation ? (
              <p className="mt-1 text-xs text-muted-foreground">{question.explanation}</p>
            ) : null}
          </li>
        );
      })}
      {data.is_submitted && data.score !== null && data.total !== null ? (
        <li className="text-sm font-medium" data-rh-quiz-score>
          Kết quả: {data.score}/{data.total} câu đúng
          {data.submitted_at ? ` — nộp lúc ${formatDateTime(data.submitted_at)}` : ""}
        </li>
      ) : null}
    </ol>
  );
}

function AccuracyChart({
  stats,
}: {
  stats: { isLoading: boolean; isError: boolean; data?: QuizStats; refetch: () => void };
}): ReactNode {
  // BE avg_score is a 0-1 ratio — the chart plots PERCENT (×100) so the
  // [0,100] axis is honest (validation 08 BUG #6: before the fix a 100%-
  // correct day sat near the bottom of the chart). No fabricated zero rows:
  // the axis simply spans the days the BE returned.
  const days = (stats.data?.days ?? []).map((day) => ({
    date: day.date,
    accuracy: Math.round(day.avg_score * 100),
  }));
  const overall = stats.data?.overall;

  return (
    <section className="rounded-lg border border-border bg-card p-4" aria-label="Biểu đồ độ chính xác quiz">
      <h2 className="text-sm font-semibold text-foreground">Độ chính xác theo ngày</h2>
      {stats.isLoading ? (
        <Skeleton className="mt-3 h-40" />
      ) : stats.isError ? (
        <div className="mt-3">
          <ErrorBanner title="Không tải được thống kê quiz" onDismiss={() => stats.refetch()} />
        </div>
      ) : days.length === 0 ? (
        <p className="mt-6 text-sm text-muted-foreground" data-rh-quiz-stats-empty>
          Chưa có dữ liệu quiz.
        </p>
      ) : (
        <>
          {/* Overall block (§4.7, F07-C2) — only with data; 0-quiz accounts
              get the empty state above, never a fabricated 0%. */}
          {overall ? (
            <p className="mt-1 text-xs text-muted-foreground" data-rh-quiz-overall>
              Độ chính xác trung bình: {Math.round(overall.avg_score * 100)}% ·{" "}
              {overall.total_submitted} bài đã nộp
            </p>
          ) : null}
          <div className="mt-3 h-40">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={days}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 10 }} />
                <ChartTooltip formatter={(value) => `${value}%`} />
                <Line
                  type="monotone"
                  dataKey="accuracy"
                  name="Độ chính xác"
                  stroke="var(--primary)"
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </section>
  );
}

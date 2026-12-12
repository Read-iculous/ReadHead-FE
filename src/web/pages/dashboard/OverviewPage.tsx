/**
 * `/dashboard` (§4.2, FE-20) — analytics overview. Metric → endpoint mapping
 * is EXPLICIT (never derived from paginated lists):
 *   articles/week + total reading time + top domains + recent documents
 *     → GET /reading/history/stats
 *   AI usage chart        → GET /users/me/usage?period=day (grouped client-side)
 *   quiz accuracy + chart → GET /quiz/stats
 *   Domain Insights       → GET /users/me/reading-insights
 * Export → GET /users/me/export (GDPR bundle; 429 → disabled button with
 * countdown). Clear-all-history requires a confirm click.
 */
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/shared/components/ui/button";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { toast } from "@/shared/components/ui/use-toast";
import {
  clearAllHistory,
  downloadGdprExport,
  fetchDomainInsights,
  fetchQuizStats,
  fetchReadingStats,
  fetchUsage,
} from "@/web/services/webPortalService";
import { toApiErrorView } from "@/web/lib/errorMessages";
import { HistoryPanel } from "@/web/pages/dashboard/HistoryPanel";
import type { UsageItem } from "@/shared/types/analytics";

/** "Xh Ym" duration formatter (F06-C4 boundary contract) — exported for tests. */
export function formatDuration(totalSeconds: number): string {
  // F06-C4: boundary-safe "Xh Ym" format — 0s → "0m", 59s → "0m 59s" rounds to
  // "1m", exactly 3600s → "1h 0m", >86400s keeps counting hours (25h …).
  const safe = Math.max(0, Math.floor(totalSeconds));
  let hours = Math.floor(safe / 3600);
  let minutes = Math.round((safe % 3600) / 60);
  if (minutes === 60) {
    hours += 1;
    minutes = 0;
  }
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

/** Group usage rows client-side: one bar per day (BE-20 rows are per day×provider×model). */
export function groupUsageByDate(items: UsageItem[]): Array<{ date: string; requests: number }> {
  const byDate = new Map<string, number>();
  for (const item of items) {
    byDate.set(item.date, (byDate.get(item.date) ?? 0) + item.request_count);
  }
  return [...byDate.entries()].map(([date, requests]) => ({ date, requests })).sort((a, b) => a.date.localeCompare(b.date));
}

function MetricCard({
  label,
  value,
  hint,
  error,
  onRetry,
}: {
  label: string;
  value: string;
  hint?: string;
  error?: boolean;
  onRetry?: () => void;
}): ReactNode {
  // F06-C6: each card owns its loading/error state — one failing source never
  // blanks the whole metrics area.
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      {error ? (
        <div className="mt-1">
          <p className="text-sm text-destructive">Không tải được số liệu.</p>
          {onRetry ? (
            <Button variant="outline" size="sm" className="mt-2" onClick={onRetry}>
              Thử lại
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <p className="mt-1 text-2xl font-semibold text-foreground">{value}</p>
          {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
        </>
      )}
    </div>
  );
}

const EXPORT_RETRY_SECONDS = 60;

export function OverviewPage(): ReactNode {
  // F06-C8 (owner 2026-12-12): the metric cards FOLLOW the date-range filter —
  // the stats endpoint takes `from`/`to` (UTC YYYY-MM-DD, §7.10) and every
  // stats-driven card re-queries when the range changes.
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const rangeInvalid = Boolean(rangeFrom && rangeTo && rangeFrom > rangeTo);

  const stats = useQuery({
    queryKey: ["web", "reading-stats", rangeFrom, rangeTo],
    queryFn: () => fetchReadingStats(rangeFrom || undefined, rangeTo || undefined),
    enabled: !rangeInvalid,
  });
  const usage = useQuery({ queryKey: ["web", "usage"], queryFn: () => fetchUsage("day") });
  const quiz = useQuery({ queryKey: ["web", "quiz-stats"], queryFn: () => fetchQuizStats() });
  const insights = useQuery({ queryKey: ["web", "insights"], queryFn: () => fetchDomainInsights() });

  const [confirmClear, setConfirmClear] = useState(false);
  const [exportCountdown, setExportCountdown] = useState(0);

  const clearHistory = useMutation({
    mutationFn: clearAllHistory,
    onSuccess: () => {
      setConfirmClear(false);
      void stats.refetch();
      void insights.refetch();
      toast({ variant: "success", title: "Đã xóa toàn bộ lịch sử đọc." });
    },
    onError: (error: unknown) => {
      toast({ variant: "destructive", title: toApiErrorView(error).detail });
    },
  });

  async function onExport(): Promise<void> {
    try {
      await downloadGdprExport();
      toast({ variant: "success", title: "Đã tải bản xuất dữ liệu (JSON)." });
    } catch (error) {
      const view = toApiErrorView(error);
      if (view.code === "RATE_LIMIT_EXCEEDED") {
        setExportCountdown(EXPORT_RETRY_SECONDS);
        const timer = setInterval(() => {
          setExportCountdown((n) => {
            if (n <= 1) clearInterval(timer);
            return Math.max(0, n - 1);
          });
        }, 1000);
        toast({ variant: "destructive", title: "Quá nhiều yêu cầu xuất dữ liệu — thử lại sau 60s." });
        return;
      }
      toast({ variant: "destructive", title: view.detail });
    }
  }

  const usageChart = useMemo(() => groupUsageByDate(usage.data?.items ?? []), [usage.data]);
  const quizChart = quiz.data?.days ?? [];
  // F06-C5: deterministic order even when two domains tie on visits.
  const topDomains = [...(stats.data?.top_domains ?? [])]
    .sort((a, b) => b.visits - a.visits || a.domain.localeCompare(b.domain))
    .slice(0, 5);
  const maxDomainVisits = Math.max(1, ...topDomains.map((d) => d.visits));
  const recent = stats.data?.recent.slice(0, 5) ?? [];
  const insightRows = insights.data?.items.slice(0, 8) ?? [];

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Dashboard</h1>
          <p className="mt-1 text-sm text-muted-foreground">Tổng quan hoạt động đọc và AI của bạn.</p>
        </div>
        <nav className="flex flex-wrap gap-3 text-sm">
          {/* FE-38: sub-page nav — the connect-extension card moved to the
              Help Center home page (§3). */}
          <Link to="/" className="text-primary underline" data-rh-home-link="">
            Trang chủ
          </Link>
          <Link to="/conversations" className="text-primary underline">
            Hội thoại
          </Link>
          <Link to="/quiz" className="text-primary underline">
            Quiz
          </Link>
          <Link to="/settings" className="text-primary underline">
            Cài đặt
          </Link>
          <Link to="/preferences" className="text-primary underline">
            Hệ thống
          </Link>
          <Link to="/highlights" className="text-primary underline">
            Highlights
          </Link>
          <Link to="/account" className="text-primary underline">
            Tài khoản
          </Link>
        </nav>
      </header>

      {stats.isError ? (
        <div className="mt-6">
          <ErrorBanner
            title="Không tải được số liệu"
            description={toApiErrorView(stats.error).detail}
            onDismiss={() => void stats.refetch()}
          />
        </div>
      ) : null}

      {/* F06-C8: the range filter drives the stats-sourced cards below. */}
      <form
        aria-label="Kỳ thống kê"
        className="mt-6 flex flex-wrap items-center gap-2 text-sm"
        onSubmit={(event) => event.preventDefault()}
      >
        <span className="text-muted-foreground">Kỳ thống kê:</span>
        <input
          aria-label="Thống kê từ ngày"
          type="date"
          value={rangeFrom}
          onChange={(e) => setRangeFrom(e.target.value)}
          className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
        />
        <span className="text-muted-foreground">→</span>
        <input
          aria-label="Thống kê đến ngày"
          type="date"
          value={rangeTo}
          onChange={(e) => setRangeTo(e.target.value)}
          className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
        />
        {(rangeFrom || rangeTo) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setRangeFrom("");
              setRangeTo("");
            }}
          >
            Xóa kỳ
          </Button>
        )}
        {rangeInvalid ? (
          <span role="alert" className="text-destructive">
            Khoảng ngày không hợp lệ: "Từ" phải trước "Đến".
          </span>
        ) : null}
      </form>

      <section aria-label="Chỉ số tổng quan" className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
        {stats.isLoading || usage.isLoading || quiz.isLoading ? (
          <>
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </>
        ) : (
          <>
            <MetricCard
              label="Bài đọc"
              value={String(stats.data?.articles_count ?? 0)}
              hint={rangeFrom || rangeTo ? "Trong kỳ đã chọn" : "7 ngày qua"}
              error={stats.isError}
              onRetry={() => void stats.refetch()}
            />
            <MetricCard
              label="Tổng thời gian đọc"
              value={formatDuration(stats.data?.total_reading_time_seconds ?? 0)}
              hint={rangeFrom || rangeTo ? "Trong kỳ đã chọn" : "Toàn bộ lịch sử"}
              error={stats.isError}
              onRetry={() => void stats.refetch()}
            />
            <MetricCard
              label="Điểm Quiz trung bình"
              value={`${Math.round(quiz.data?.overall.avg_score ?? 0)}%`}
              hint={`${quiz.data?.overall.total_submitted ?? 0} lượt làm bài`}
              error={quiz.isError}
              onRetry={() => void quiz.refetch()}
            />
          </>
        )}
      </section>

      <section className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-lg border border-border bg-card p-4" aria-label="Biểu đồ AI usage">
          <h2 className="text-sm font-semibold text-foreground">AI requests theo ngày</h2>
          {usage.isLoading ? (
            <Skeleton className="mt-3 h-40" />
          ) : usageChart.length === 0 ? (
            <p className="mt-6 text-sm text-muted-foreground">Chưa có request AI nào được ghi nhận.</p>
          ) : (
            <div className="mt-3 h-40">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={usageChart}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                  <ChartTooltip />
                  <Bar dataKey="requests" fill="var(--primary)" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-lg border border-border bg-card p-4" aria-label="Biểu đồ quiz">
          <h2 className="text-sm font-semibold text-foreground">Quiz — điểm trung bình theo ngày</h2>
          {quiz.isLoading ? (
            <Skeleton className="mt-3 h-40" />
          ) : quizChart.length === 0 ? (
            <p className="mt-6 text-sm text-muted-foreground">Chưa có quiz nào được chấm điểm.</p>
          ) : (
            <div className="mt-3 h-40">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={quizChart}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 10 }} />
                  <ChartTooltip />
                  <Line type="monotone" dataKey="avg_score" stroke="var(--primary)" dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </section>

      <section className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-lg border border-border bg-card p-4">
          <h2 className="text-sm font-semibold text-foreground">Top domains</h2>
          {stats.isLoading ? (
            <Skeleton className="mt-3 h-32" />
          ) : topDomains.length === 0 ? (
            <EmptyState title="Chưa có dữ liệu domain" description="Lịch sử đọc sẽ hiển thị ở đây." />
          ) : (
            <ul className="mt-3 space-y-2">
              {topDomains.map((domain) => (
                <li key={domain.domain} className="text-sm">
                  <div className="flex items-center justify-between">
                    <span className="truncate text-foreground">{domain.domain}</span>
                    <span className="ml-3 shrink-0 text-muted-foreground">
                      {domain.visits} lượt · {formatDuration(domain.reading_time_seconds)}
                    </span>
                  </div>
                  {/* F06-C1: share bar — width proportional to the top domain. */}
                  <div className="mt-1 h-1.5 rounded bg-muted" aria-hidden="true">
                    <div
                      className="h-1.5 rounded bg-primary"
                      style={{ width: `${Math.round((domain.visits / maxDomainVisits) * 100)}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-lg border border-border bg-card p-4">
          <h2 className="text-sm font-semibold text-foreground">Tài liệu gần đây</h2>
          {stats.isLoading ? (
            <Skeleton className="mt-3 h-32" />
          ) : recent.length === 0 ? (
            <EmptyState title="Chưa có tài liệu nào" description="Hãy bắt đầu đọc với extension ReadHead." />
          ) : (
            <ul className="mt-3 space-y-2">
              {recent.map((doc) => (
                <li key={doc.id} className="text-sm">
                  <a href={doc.page_url} target="_blank" rel="noreferrer" className="truncate font-medium text-foreground underline">
                    {doc.page_title ?? doc.page_url}
                  </a>
                  <span className="ml-2 text-muted-foreground">{formatDuration(doc.reading_time_seconds)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="mt-8 rounded-lg border border-border bg-card p-4">
        <h2 className="text-sm font-semibold text-foreground">Domain Insights</h2>
        {insights.isLoading ? (
          <Skeleton className="mt-3 h-32" />
        ) : insightRows.length === 0 ? (
          <EmptyState title="Chưa có insight nào" description="Insight xuất hiện sau khi bạn đọc và làm quiz đủ nhiều." />
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="py-2 pr-4">Domain</th>
                  <th className="py-2 pr-4">Điểm quiz TB</th>
                  <th className="py-2 pr-4">Xu hướng</th>
                  <th className="py-2 pr-4">Tần suất nhờ AI</th>
                  <th className="py-2">Mẫu</th>
                </tr>
              </thead>
              <tbody>
                {insightRows.map((row) => (
                  <tr key={row.domain} className="border-t border-border">
                    <td className="py-2 pr-4 font-medium text-foreground">{row.domain}</td>
                    <td className="py-2 pr-4">{row.avg_quiz_score === null ? "—" : `${Math.round(row.avg_quiz_score)}%`}</td>
                    <td className="py-2 pr-4">
                      {row.quiz_trend === "up" ? "↑" : row.quiz_trend === "down" ? "↓" : row.quiz_trend === "flat" ? "→" : "—"}
                    </td>
                    <td className="py-2 pr-4">
                      {row.assist_request_rate === null ? "—" : `${Math.round(row.assist_request_rate * 100)}%`}
                    </td>
                    <td className="py-2">
                      {row.has_sufficient_data ? row.sample_size : `${row.sample_size} (chưa đủ)`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* FE-38 (§4.2): the browsing-history table merged into the dashboard
          (the standalone /dashboard/history route redirects here). */}
      <div className="mt-8">
        <HistoryPanel />
      </div>

      <section className="mt-8 rounded-lg border border-border bg-card p-4" aria-label="Dữ liệu và quyền riêng tư">
        <h2 className="text-sm font-semibold text-foreground">Dữ liệu của bạn</h2>
        <div className="mt-3 flex flex-wrap gap-3">
          <Button variant="outline" disabled={exportCountdown > 0} onClick={() => void onExport()}>
            {exportCountdown > 0 ? `Xuất dữ liệu (${exportCountdown}s)` : "Xuất dữ liệu (JSON)"}
          </Button>
          {confirmClear ? (
            <>
              <Button
                variant="destructive"
                disabled={clearHistory.isPending}
                onClick={() => clearHistory.mutate()}
              >
                Xác nhận xóa toàn bộ lịch sử
              </Button>
              <Button variant="ghost" onClick={() => setConfirmClear(false)}>
                Hủy
              </Button>
            </>
          ) : (
            <Button variant="ghost" onClick={() => setConfirmClear(true)}>
              Xóa toàn bộ lịch sử đọc
            </Button>
          )}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Bản xuất JSON tuân theo GDPR (giới hạn 5 lần/phút). Xóa lịch sử là vĩnh viễn.
        </p>
      </section>
    </main>
  );
}

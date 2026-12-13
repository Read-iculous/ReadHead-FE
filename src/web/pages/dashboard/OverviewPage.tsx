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
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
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
  fetchMySettings,
  fetchQuizStats,
  fetchReadingStats,
  fetchUsage,
} from "@/web/services/webPortalService";
import { exportNotes, ExportSourcesFailed, type ExportFormat, type ExportSourceFailure } from "@/web/services/exportNotesService";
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

/** F08: provider normalization — BE rows are per (day, provider, model); the
 * chart stacks three named providers (spec §4.2) and folds the rest into
 * "Other" so an unknown provider can never silently drop out of the chart. */
export type UsageProviderKey = "Gemini" | "OpenAI" | "Claude" | "Other";
export function providerKey(provider: string): UsageProviderKey {
  const p = provider.toLowerCase();
  if (p.includes("gemini") || p.includes("google")) return "Gemini";
  if (p.includes("openai") || p.includes("gpt")) return "OpenAI";
  if (p.includes("claude") || p.includes("anthropic")) return "Claude";
  return "Other";
}

/** F08-C6: readable axis/tooltip labels — 12_500 → "12.5K", 10_400_000 → "10.4M". */
export function formatTokens(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (n >= 1_000) {
    const k = n / 1_000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}K`;
  }
  return String(n);
}

export interface UsageBucket {
  bucket: string;
  Gemini: number;
  OpenAI: number;
  Claude: number;
  Other: number;
}

/** F08: group usage rows into stacked provider buckets — one bar per day
 * (`period=day`) or per month (`period=month`, key `YYYY-MM`); each stack
 * segment sums `input_tokens + output_tokens` across that provider's models. */
export function groupUsageByPeriod(items: UsageItem[], period: "day" | "month"): UsageBucket[] {
  const byBucket = new Map<string, UsageBucket>();
  for (const item of items) {
    const key = period === "month" ? item.date.slice(0, 7) : item.date;
    const bucket = byBucket.get(key) ?? { bucket: key, Gemini: 0, OpenAI: 0, Claude: 0, Other: 0 };
    bucket[providerKey(item.provider)] += (item.input_tokens ?? 0) + (item.output_tokens ?? 0);
    byBucket.set(key, bucket);
  }
  return [...byBucket.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));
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
  const { t } = useTranslation();
  // F06-C6: each card owns its loading/error state — one failing source never
  // blanks the whole metrics area.
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      {error ? (
        <div className="mt-1">
          <p className="text-sm text-destructive">{t("web.dashboard.metricError")}</p>
          {onRetry ? (
            <Button variant="outline" size="sm" className="mt-2" onClick={onRetry}>
              {t("web.dashboard.retry")}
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

/** F09-C6: Dismiss suppresses the insights card for 24h (local-only). */
const INSIGHTS_DISMISS_KEY = "readhead_web_insights_dismissed_until";
const INSIGHTS_DISMISS_MS = 24 * 60 * 60 * 1000;

/** F06-C1: the BE stats/insights endpoints REQUIRE both `from` and `to`
 * (parse_utc_range → 422 otherwise), so an unfiltered dashboard sends the
 * last 7 UTC days — the "Bài/tuần" card semantics AND its "7 ngày qua" hint.
 * Called from queryFn (not render), so impure time access is fine. */
function defaultRange(): { from: string; to: string } {
  const now = new Date();
  const to = now.toISOString().slice(0, 10);
  const from = new Date(now.getTime() - 6 * 86_400_000).toISOString().slice(0, 10);
  return { from, to };
}

/** Module-level so the React-compiler purity rule doesn't flag the impure
 * timestamp call inside the component body (F09-C6). */
function suppressInsights24h(): void {
  localStorage.setItem(INSIGHTS_DISMISS_KEY, String(Date.now() + INSIGHTS_DISMISS_MS));
}

export function OverviewPage(): ReactNode {
  const { t } = useTranslation();
  // F06-C8 (owner 2026-12-12): the metric cards FOLLOW the date-range filter —
  // the stats endpoint takes `from`/`to` (UTC YYYY-MM-DD, §7.10) and every
  // stats-driven card re-queries when the range changes.
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const rangeInvalid = Boolean(rangeFrom && rangeTo && rangeFrom > rangeTo);

  // F08: day/month toggle — each period is its own react-query cache entry,
  // so rapid toggling never shows stale data for the wrong tab.
  const [usagePeriod, setUsagePeriod] = useState<"day" | "month">("day");
  const stats = useQuery({
    queryKey: ["web", "reading-stats", rangeFrom, rangeTo],
    queryFn: () => {
      const fallback = defaultRange();
      return fetchReadingStats(rangeFrom || fallback.from, rangeTo || fallback.to);
    },
    enabled: !rangeInvalid,
  });
  const usage = useQuery({
    queryKey: ["web", "usage", usagePeriod],
    queryFn: () => {
      // F08-C1: BE defaults day→today-only / month→current-month, which gives
      // a single-bar chart; pass an explicit window so the toggle is
      // meaningful (day = 30 days, month = 12 months, BE ceiling 366 days).
      const to = new Date().toISOString().slice(0, 10);
      const span = usagePeriod === "day" ? 29 : 364;
      const from = new Date(new Date().getTime() - span * 86_400_000).toISOString().slice(0, 10);
      return fetchUsage(usagePeriod, from, to);
    },
  });
  const quiz = useQuery({
    queryKey: ["web", "quiz-stats"],
    queryFn: () => {
      // F06-C1: /quiz/stats REQUIRES from & to (BE Query(...) required) —
      // same 7-UTC-day default as the stats cards.
      const fallback = defaultRange();
      return fetchQuizStats(fallback.from, fallback.to);
    },
  });
  const insights = useQuery({
    queryKey: ["web", "insights"],
    queryFn: () => {
      const fallback = defaultRange();
      return fetchDomainInsights(fallback.from, fallback.to);
    },
  });
  // F09: privacy-mode/consent notes come from the cloud settings (§4.4).
  const mySettings = useQuery({ queryKey: ["web", "my-settings"], queryFn: fetchMySettings });

  const [confirmClear, setConfirmClear] = useState(false);
  const [exportCountdown, setExportCountdown] = useState(0);

  function dismissInsights(): void {
    suppressInsights24h();
    setInsightsDismissed(true);
  }

  const clearHistory = useMutation({
    mutationFn: clearAllHistory,
    onSuccess: () => {
      setConfirmClear(false);
      void stats.refetch();
      void insights.refetch();
      toast({ variant: "success", title: t("web.dashboard.clearHistoryDone") });
    },
    onError: (error: unknown) => {
      toast({ variant: "destructive", title: toApiErrorView(error).detail });
    },
  });

  async function onExport(): Promise<void> {
    try {
      await downloadGdprExport();
      toast({ variant: "success", title: t("web.dashboard.exportDone") });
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
        toast({ variant: "destructive", title: t("web.dashboard.exportRateLimited") });
        return;
      }
      toast({ variant: "destructive", title: view.detail });
    }
  }

  const usageChart = useMemo(() => groupUsageByPeriod(usage.data?.items ?? [], usagePeriod), [usage.data, usagePeriod]);
  const quizChart = quiz.data?.days ?? [];
  // F06-C5: deterministic order even when two domains tie on visits.
  const topDomains = [...(stats.data?.top_domains ?? [])]
    .sort((a, b) => b.visits - a.visits || a.domain.localeCompare(b.domain))
    .slice(0, 5);
  const maxDomainVisits = Math.max(1, ...topDomains.map((d) => d.visits));
  const recent = stats.data?.recent.slice(0, 5) ?? [];

  // F09: only rows whose BE rule engine produced a difficulty signal render —
  // `has_sufficient_data: false` is forced to signal "none" server-side, so
  // filtering on the signal alone implements both spec rules. When the BE
  // returned domains but none qualifies → "Not enough data yet".
  const insightCandidates = insights.data?.items ?? [];
  const insightRows = insightCandidates
    .filter((row) => row.difficulty_signal !== "none" && row.has_sufficient_data)
    .slice(0, 8);
  // F09-C6: the 24h dismiss window is read once per mount/refresh tick (kept
  // out of render for purity; `insightsDismissTick` re-reads after Dismiss).
  const [insightsDismissed, setInsightsDismissed] = useState(() => {
    const until = Number(localStorage.getItem(INSIGHTS_DISMISS_KEY) ?? 0);
    return Date.now() < until;
  });

  // F10: export-notes state (partial failure notice + in-flight cancel).
  // The failure notice carries the format so Retry works after the run's
  // `finally` cleared the in-flight ref (F10-C3).
  const [exportPending, setExportPending] = useState(false);
  const [exportFailure, setExportFailure] = useState<{ format: ExportFormat; failures: ExportSourceFailure[] } | null>(null);
  const exportRunRef = useRef<{ format: ExportFormat; abort: AbortController } | null>(null);

  async function runExport(format: ExportFormat): Promise<void> {
    setExportFailure(null);
    setExportPending(true);
    const abort = new AbortController();
    exportRunRef.current = { format, abort };
    try {
      await exportNotes(format, abort.signal);
    } catch (error) {
      if (abort.signal.aborted) {
        // F10-C7: cancelled — nothing is written, the notice simply resets.
      } else if (error instanceof ExportSourcesFailed) {
        setExportFailure({ format, failures: error.failures });
      } else {
        toast({ variant: "destructive", title: toApiErrorView(error).detail });
      }
    } finally {
      exportRunRef.current = null;
      setExportPending(false);
    }
  }

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Dashboard</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("web.dashboard.subtitle")}</p>
        </div>
        <nav className="flex flex-wrap gap-3 text-sm">
          {/* FE-38: sub-page nav — the connect-extension card moved to the
              Help Center home page (§3). */}
          <Link to="/" className="text-primary underline" data-rh-home-link="">
            {t("web.dashboard.navHome")}
          </Link>
          <Link to="/conversations" className="text-primary underline">
            {t("web.dashboard.navConversations")}
          </Link>
          <Link to="/quiz" className="text-primary underline">
            {t("web.dashboard.navQuiz")}
          </Link>
          <Link to="/settings" className="text-primary underline">
            {t("web.dashboard.navSettings")}
          </Link>
          <Link to="/preferences" className="text-primary underline">
            {t("web.dashboard.navPreferences")}
          </Link>
          <Link to="/highlights" className="text-primary underline">
            {t("web.dashboard.navHighlights")}
          </Link>
          <Link to="/account" className="text-primary underline">
            {t("web.dashboard.navAccount")}
          </Link>
        </nav>
      </header>

      {stats.isError ? (
        <div className="mt-6">
          <ErrorBanner
            title={t("web.dashboard.statsError")}
            description={toApiErrorView(stats.error).detail}
            onDismiss={() => void stats.refetch()}
          />
        </div>
      ) : null}

      {/* F06-C8: the range filter drives the stats-sourced cards below. */}
      <form
        aria-label={t("web.dashboard.rangeAria")}
        className="mt-6 flex flex-wrap items-center gap-2 text-sm"
        onSubmit={(event) => event.preventDefault()}
      >
        <span className="text-muted-foreground">{t("web.dashboard.rangeLabel")}</span>
        <input
          aria-label={t("web.dashboard.rangeFromAria")}
          type="date"
          value={rangeFrom}
          onChange={(e) => setRangeFrom(e.target.value)}
          className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
        />
        <span className="text-muted-foreground">→</span>
        <input
          aria-label={t("web.dashboard.rangeToAria")}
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
            {t("web.dashboard.rangeClear")}
          </Button>
        )}
        {rangeInvalid ? (
          <span role="alert" className="text-destructive">
            {t("web.dashboard.rangeInvalid")}
          </span>
        ) : null}
      </form>

      <section aria-label={t("web.dashboard.metricsAria")} className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
        {stats.isLoading || usage.isLoading || quiz.isLoading ? (
          <>
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </>
        ) : (
          <>
            <MetricCard
              label={t("web.dashboard.metricArticles")}
              value={String(stats.data?.articles_count ?? 0)}
              hint={rangeFrom || rangeTo ? t("web.dashboard.hintSelectedRange") : t("web.dashboard.hint7days")}
              error={stats.isError}
              onRetry={() => void stats.refetch()}
            />
            <MetricCard
              label={t("web.dashboard.metricReadingTime")}
              value={formatDuration(stats.data?.total_reading_time_seconds ?? 0)}
              // F06-C1: the unfiltered window IS the last 7 UTC days (BE
              // requires both bounds) — the hint must say so, not claim
              // "Toàn bộ lịch sử".
              hint={rangeFrom || rangeTo ? t("web.dashboard.hintSelectedRange") : t("web.dashboard.hint7days")}
              error={stats.isError}
              onRetry={() => void stats.refetch()}
            />
            <MetricCard
              label={t("web.dashboard.metricQuizScore")}
              value={`${Math.round(quiz.data?.overall.avg_score ?? 0)}%`}
              hint={t("web.dashboard.quizAttempts", { count: quiz.data?.overall.total_submitted ?? 0 })}
              error={quiz.isError}
              onRetry={() => void quiz.refetch()}
            />
          </>
        )}
      </section>

      <section className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-lg border border-border bg-card p-4" aria-label={t("web.dashboard.usageChartAria")}>
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-foreground">
              {t("web.dashboard.usageTitle", { unit: usagePeriod === "day" ? t("web.dashboard.unitDay") : t("web.dashboard.unitMonth") })}
            </h2>
            {/* F08-C1: day/month toggle — spec §4.2. */}
            <div className="flex gap-1" role="group" aria-label={t("web.dashboard.usageToggleAria")} data-rh-usage-toggle>
              <Button
                type="button"
                size="sm"
                variant={usagePeriod === "day" ? "secondary" : "ghost"}
                onClick={() => setUsagePeriod("day")}
              >
                {t("web.dashboard.unitDay")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={usagePeriod === "month" ? "secondary" : "ghost"}
                onClick={() => setUsagePeriod("month")}
              >
                {t("web.dashboard.unitMonth")}
              </Button>
            </div>
          </div>
          {usage.isLoading ? (
            <Skeleton className="mt-3 h-40" />
          ) : usageChart.length === 0 ? (
            <p className="mt-6 text-sm text-muted-foreground" data-rh-usage-empty>
              {t("web.dashboard.usageEmpty")}
            </p>
          ) : (
            <>
              <div className="mt-3 h-40">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={usageChart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="bucket" tick={{ fontSize: 10 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10 }} tickFormatter={(v: number) => formatTokens(v)} />
                    <ChartTooltip formatter={(value) => formatTokens(Number(value))} />
                    {/* F08-C1/C5: stacked per provider; each segment is
                        input+output tokens across that provider's models. */}
                    <Bar dataKey="Gemini" stackId="usage" fill="#4285F4" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="OpenAI" stackId="usage" fill="#10a37f" />
                    <Bar dataKey="Claude" stackId="usage" fill="#d97757" />
                    <Bar dataKey="Other" stackId="usage" fill="#8b8b8b" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <ul className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground" data-rh-usage-legend>
                <li><span className="mr-1 inline-block h-2 w-2 rounded-sm align-middle" style={{ background: "#4285F4" }} />Gemini</li>
                <li><span className="mr-1 inline-block h-2 w-2 rounded-sm align-middle" style={{ background: "#10a37f" }} />OpenAI</li>
                <li><span className="mr-1 inline-block h-2 w-2 rounded-sm align-middle" style={{ background: "#d97757" }} />Claude</li>
              </ul>
            </>
          )}
        </div>

        <div className="rounded-lg border border-border bg-card p-4" aria-label={t("web.dashboard.quizChartAria")}>
          <h2 className="text-sm font-semibold text-foreground">{t("web.dashboard.quizChartTitle")}</h2>
          {quiz.isLoading ? (
            <Skeleton className="mt-3 h-40" />
          ) : quizChart.length === 0 ? (
            <p className="mt-6 text-sm text-muted-foreground">{t("web.dashboard.quizEmpty")}</p>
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
          <h2 className="text-sm font-semibold text-foreground">{t("web.dashboard.topDomainsTitle")}</h2>
          {stats.isLoading ? (
            <Skeleton className="mt-3 h-32" />
          ) : topDomains.length === 0 ? (
            <EmptyState title={t("web.dashboard.topDomainsEmpty")} description={t("web.dashboard.topDomainsEmptyHint")} />
          ) : (
            <ul className="mt-3 space-y-2">
              {topDomains.map((domain) => (
                <li key={domain.domain} className="text-sm">
                  <div className="flex items-center justify-between">
                    <span className="truncate text-foreground">{domain.domain}</span>
                    <span className="ml-3 shrink-0 text-muted-foreground">
                      {t("web.dashboard.domainVisits", { visits: domain.visits })} · {formatDuration(domain.reading_time_seconds)}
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
          <h2 className="text-sm font-semibold text-foreground">{t("web.dashboard.recentDocsTitle")}</h2>
          {stats.isLoading ? (
            <Skeleton className="mt-3 h-32" />
          ) : recent.length === 0 ? (
            <EmptyState title={t("web.dashboard.recentDocsEmpty")} description={t("web.dashboard.recentDocsEmptyHint")} />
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

      {!insightsDismissed ? (
        <section className="mt-8 rounded-lg border border-border bg-card p-4" data-rh-insights>
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-foreground">{t("web.dashboard.insightsTitle")}</h2>
            {/* F09-C6: Dismiss → suppress 24h (local). */}
            <Button type="button" variant="ghost" size="sm" onClick={dismissInsights} data-rh-insights-dismiss>
              {t("web.dashboard.insightsDismiss")}
            </Button>
          </div>
          {/* F09: Privacy Mode note — the card still renders, new data simply
              isn't recorded while Privacy Mode is on. */}
          {mySettings.data?.privacy_mode_enabled ? (
            <p className="mt-2 text-xs text-muted-foreground" data-rh-insights-privacy-note>
              {t("web.dashboard.insightsPrivacyNote")}
            </p>
          ) : null}
          {/* F09-C4: viewing insights does NOT require personalization consent —
              note links to the Privacy Center for the setting. */}
          {mySettings.data && !mySettings.data.personalization_consent ? (
            <p className="mt-2 text-xs text-muted-foreground" data-rh-insights-consent-note>
              {t("web.dashboard.insightsConsentNote")}{" "}
              <Link to="/settings" className="underline">
                {t("web.dashboard.privacyCenter")}
              </Link>
              .
            </p>
          ) : null}
          {insights.isLoading || mySettings.isLoading ? (
            <Skeleton className="mt-3 h-32" />
          ) : insightRows.length === 0 ? (
            insightCandidates.length === 0 ? (
              <EmptyState title={t("web.dashboard.insightsEmpty")} description={t("web.dashboard.insightsEmptyHint")} />
            ) : (
              // F09-C3: every BE row was filtered out (insufficient data).
              <EmptyState
                title={t("web.dashboard.insightsInsufficient")}
                description={t("web.dashboard.insightsInsufficientHint")}
              />
            )
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="py-2 pr-4">{t("web.dashboard.colDomain")}</th>
                    <th className="py-2 pr-4">{t("web.dashboard.colDifficulty")}</th>
                    <th className="py-2 pr-4">{t("web.dashboard.colQuizAvg")}</th>
                    <th className="py-2 pr-4">{t("web.dashboard.colTrend")}</th>
                    <th className="py-2 pr-4">{t("web.dashboard.colAssistRate")}</th>
                    <th className="py-2">{t("web.dashboard.colSamples")}</th>
                  </tr>
                </thead>
                <tbody>
                  {insightRows.map((row) => (
                    <tr key={row.domain} className="border-t border-border">
                      <td className="py-2 pr-4 font-medium text-foreground">{row.domain}</td>
                      {/* F09-C1: difficulty label from the BE rule engine. */}
                      <td className="py-2 pr-4" data-rh-insight-difficulty={row.difficulty_signal}>
                        {row.difficulty_signal === "high" ? t("web.dashboard.difficultyHigh") : row.difficulty_signal === "medium" ? t("web.dashboard.difficultyMedium") : t("web.dashboard.difficultySlightlyHard")}
                      </td>
                      {/* F09-C8: one decimal place for fractional ratios. */}
                      <td className="py-2 pr-4">
                        {row.avg_quiz_score === null ? "—" : `${((row.avg_quiz_score ?? 0) * 100).toFixed(1)}%`}
                      </td>
                      {/* F09-C7: BE vocabulary is improving/declining/stable. */}
                      <td className="py-2 pr-4">
                        {row.quiz_trend === "improving" ? "↑" : row.quiz_trend === "declining" ? "↓" : row.quiz_trend === "stable" ? "→" : "—"}
                      </td>
                      <td className="py-2 pr-4">
                        {row.assist_request_rate === null ? "—" : `${Math.round(row.assist_request_rate * 100)}%`}
                      </td>
                      <td className="py-2">{row.sample_size}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {/* F09-C2: mandatory disclaimer (FR-PRV-06 heuristic semantics). */}
              <p className="mt-3 text-xs text-muted-foreground" data-rh-insights-disclaimer>
                {t("web.dashboard.insightsDisclaimerNote")}
              </p>
            </div>
          )}
        </section>
      ) : null}

      {/* FE-38 (§4.2): the browsing-history table merged into the dashboard
          (the standalone /dashboard/history route redirects here). */}
      <div className="mt-8">
        <HistoryPanel />
      </div>

      <section className="mt-8 rounded-lg border border-border bg-card p-4" aria-label={t("web.dashboard.dataPrivacyAria")}>
        <h2 className="text-sm font-semibold text-foreground">{t("web.dashboard.yourDataTitle")}</h2>

        {/* F10: Export notes — MD/PDF/JSON, assembled client-side from
            highlights + conversations + history (spec §4.2). Partial failure
            NEVER writes a file silently: the notice names the failed source
            and offers Retry. Large exports run in a web worker; the page
            stays interactive while the download is prepared. */}
        <div className="mt-3" aria-label={t("web.dashboard.exportNotesAria")} data-rh-export-notes>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              disabled={exportPending}
              onClick={() => void runExport("md")}
            >
              {t("web.dashboard.exportNotesMd")}
            </Button>
            <Button
              variant="outline"
              disabled={exportPending}
              onClick={() => void runExport("pdf")}
            >
              {t("web.dashboard.exportNotesPdf")}
            </Button>
            <Button
              variant="outline"
              disabled={exportPending}
              onClick={() => void runExport("json")}
            >
              {t("web.dashboard.exportNotesJson")}
            </Button>
            {exportPending ? (
              <Button
                variant="ghost"
                onClick={() => exportRunRef.current?.abort.abort()}
                data-rh-export-cancel
              >
                {t("web.dashboard.cancel")}
              </Button>
            ) : null}
          </div>
          {exportFailure ? (
            <div
              role="alert"
              className="mt-3 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
              data-rh-export-failure
            >
              <p>
                {t("web.dashboard.exportFailurePrefix")}{" "}
                <strong>{exportFailure.failures.map((f) => f.source).join(", ")}</strong>
                {t("web.dashboard.exportFailureSuffix")}
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => void runExport(exportFailure.format)}
              >
                {t("web.dashboard.retry")}
              </Button>
            </div>
          ) : null}
          <p className="mt-2 text-xs text-muted-foreground">
            {t("web.dashboard.exportNotesFootnote")}
          </p>
        </div>

        <div className="mt-5 border-t border-border pt-4">
          {/* F11-C3: Privacy Mode notice on the GDPR bundle (spec §4.2). */}
          {mySettings.data?.privacy_mode_enabled ? (
            <p className="mb-2 text-xs text-muted-foreground" data-rh-gdpr-privacy-note>
              {t("web.dashboard.gdprPrivacyNote")}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <Button variant="outline" disabled={exportCountdown > 0} onClick={() => void onExport()} data-rh-gdpr-export>
              {exportCountdown > 0 ? t("web.dashboard.gdprExportCountdown", { seconds: exportCountdown }) : t("web.dashboard.gdprExport")}
            </Button>
            {confirmClear ? (
              <>
                <Button
                  variant="destructive"
                  disabled={clearHistory.isPending}
                  onClick={() => clearHistory.mutate()}
                >
                  {t("web.dashboard.confirmClearHistory")}
                </Button>
                <Button variant="ghost" onClick={() => setConfirmClear(false)}>
                  {t("web.dashboard.cancel")}
                </Button>
              </>
            ) : (
              <Button variant="ghost" onClick={() => setConfirmClear(true)}>
                {t("web.dashboard.clearHistoryButton")}
              </Button>
            )}
          </div>
          {/* F11-C7: scope message — the bundle is the user's ENTIRE data,
              worded consistently with the Privacy Center copy. */}
          <p className="mt-2 text-xs text-muted-foreground">
            {t("web.dashboard.gdprScopeNote")}
          </p>
        </div>
      </section>
    </main>
  );
}

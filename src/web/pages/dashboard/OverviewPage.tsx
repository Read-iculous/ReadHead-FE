/**
 * `/dashboard` (§4.2, FE-20) — analytics overview. Metric → endpoint mapping
 * is EXPLICIT (never derived from paginated lists):
 *   articles/week + total reading time + top domains + recent documents
 *     → GET /reading/history/stats
 *   AI usage chart        → GET /users/me/usage?period=day (grouped client-side)
 *   quiz accuracy + chart → GET /quiz/stats
 *   Domain Insights       → GET /users/me/reading-insights
 * Owner request 2026-12-18: the "Dữ liệu của bạn" card (GDPR export +
 * clear-all-history + the earlier notes export) was REMOVED from the
 * dashboard — the GDPR export button now lives in Settings → Privacy
 * Center (in-place download); clear-all-history was already there.
 */
import { lazy, Suspense, useMemo, useState, type ReactNode, type SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import {
  fetchDomainInsights,
  fetchMySettings,
  fetchQuizStats,
  fetchReadingStats,
  fetchUsage,
} from "@/web/services/webPortalService";
import { toApiErrorView } from "@/web/lib/errorMessages";
import { HistoryPanel } from "@/web/pages/dashboard/HistoryPanel";
import { PortalNav } from "@/web/pages/PortalNav";
import { addDaysIso, groupUsageByPeriod, localHourKey, rollingWeekBuckets, todayIso } from "./usageChart";

// Owner feedback 2026-12-16 ("load siêu chậm từ lúc thêm biểu đồ"): recharts
// is a ~6 MB dev chunk that used to sit in the initial page graph. Lazy-loading
// the two chart cards keeps the dashboard's first paint on the fast path —
// metrics, top domains, recent docs and history render immediately, charts
// stream in right after. Same UI, same hooks (data is passed down as props).
const DashboardCharts = lazy(() => import("./DashboardCharts"));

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
  // Owner request 2026-12-18: the standalone "Kỳ thống kê" from/to form is
  // GONE — one shared anchor (a picked date) now drives the metric cards AND
  // both charts. HCI defaults (owner 2026-12-18): each mode remembers its own
  // anchor, initialized so every view ENDS at today (analytics-standard
  // recency default — the default window is always full of data):
  //   Ngày  → today;  Tuần → today−6 (7-day window ends today);
  //   Tháng → today (rolling 28-day window of 4×7-day chunks ends today).
  const [anchors, setAnchors] = useState<{ day: string; week: string; month: string }>(() => {
    const today = todayIso();
    return { day: today, week: addDaysIso(today, -6), month: today };
  });

  // F08: day/month toggle — each period is its own react-query cache entry,
  // so rapid toggling never shows stale data for the wrong tab.
  // Owner request 2026-12-16: ONE shared Ngày/Tuần/Tháng toggle drives BOTH
  // the AI-usage and quiz charts — Ngày → hourly LINE (rolling 24h),
  // Tuần → daily BARS (7 days), Tháng → monthly BARS (12 months).
  // Owner request 2026-12-18: each mode is anchored on the picked date —
  //   Ngày  → that exact day (hourly line only when it IS today — the BE's
  //          `hour` period is a rolling 24 h window that ignores from/to);
  //   Tuần  → 7 days starting at the picked day;
  //   Tháng → the picked month, split into weekly bars.
  const [usagePeriod, setUsagePeriod] = useState<"day" | "week" | "month">("day");
  const anchor = anchors[usagePeriod];
  const setAnchor = (value: SetStateAction<string>): void =>
    setAnchors((prev) => {
      const next = typeof value === "function" ? value(prev[usagePeriod]) : value;
      return { ...prev, [usagePeriod]: next };
    });
  const usageIsHourly = usagePeriod === "day";
  /** Minutes EAST of UTC (JS `getTimezoneOffset` is the opposite sign) —
   * the BE shifts the anchor day by this to bucket hours in the viewer's
   * wall clock (F-MODEL-3). */
  const tzOffsetMinutes = -new Date().getTimezoneOffset();
  const statsWindow = useMemo((): { from: string; to: string } => {
    if (usagePeriod === "day") return { from: anchor, to: anchor };
    if (usagePeriod === "week") return { from: anchor, to: addDaysIso(anchor, 6) };
    // Rolling 28-day window (4×7-day chunks) ending at the anchor.
    return { from: addDaysIso(anchor, -27), to: anchor };
  }, [usagePeriod, anchor]);
  const stats = useQuery({
    queryKey: ["web", "reading-stats", statsWindow.from, statsWindow.to],
    queryFn: () => fetchReadingStats(statsWindow.from, statsWindow.to),
  });
  const usage = useQuery({
    queryKey: ["web", "usage", usagePeriod, anchor],
    // Owner feedback 2026-12-16: toggles felt slow because every click
    // refetched (default staleTime 0). Cache each window for a minute and
    // keep the previous chart on screen while a new window loads.
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    queryFn: () => {
      // F-MODEL-3 (diag 2026-12-19): "Ngày" is ALWAYS an hourly line for the
      // PICKED day — the BE anchors the 24 hour buckets on `date` + the
      // viewer's tz offset. The old rolling-24h window (a) silently dropped
      // yesterday-evening rows after local midnight (all-zero chart every
      // morning) and (b) degraded a picked PAST day to a single daily bar.
      if (usageIsHourly) return fetchUsage("hour", undefined, undefined, anchor, tzOffsetMinutes);
      return fetchUsage(usagePeriod, statsWindow.from, statsWindow.to);
    },
  });
  const quiz = useQuery({
    queryKey: ["web", "quiz-stats", usagePeriod, anchor],
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    queryFn: () => {
      // Same shared anchor as the usage chart (F06-C1: /quiz/stats REQUIRES
      // from & to for daily buckets). F-MODEL-3: hour buckets anchor on the
      // picked day + tz offset (never the rolling window).
      if (usageIsHourly) return fetchQuizStats(undefined, undefined, "hour", anchor, tzOffsetMinutes);
      return fetchQuizStats(statsWindow.from, statsWindow.to);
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

  function dismissInsights(): void {
    suppressInsights24h();
    setInsightsDismissed(true);
  }

  const usageChart = useMemo(
    () =>
      groupUsageByPeriod(
        usage.data?.items ?? [],
        usageIsHourly ? "hour" : usagePeriod,
        anchor,
      ),
    [usage.data, usagePeriod, usageIsHourly, anchor],
  );
  // Owner request 2026-12-16: the quiz chart ALWAYS renders its full point
  // set — 24 hourly (line, 0-filled so the line runs unbroken), 7 daily /
  // weekly-chunk (0-filled) bars. Monthly buckets fold the BE's daily rows
  // with an attempts-weighted average (a plain mean would let a 1-attempt
  // day shout as loud as a 20-attempt day).
  const quizChart = useMemo(() => {
    const days = quiz.data?.days ?? [];
    if (usageIsHourly) {
      // BE hour rows are UTC — re-key to LOCAL wall-clock hours (UTC+7) and
      // render the FIXED 00h→23h axis of the anchor day, matching the usage
      // chart (owner 2026-12-18: a rolling axis starting at an odd hour read
      // as misaligned).
      const byHour = new Map<string, { attempts: number; avg_score: number }>();
      const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
      for (const d of sorted) {
        // BE `avg_score` is a 0–1 ratio — ×100 to plot on the 0–100 axis.
        byHour.set(localHourKey(d.date), { attempts: d.attempts, avg_score: d.avg_score * 100 });
      }
      const out: Array<{ date: string; attempts: number; avg_score: number }> = [];
      const pad = (n: number): string => String(n).padStart(2, "0");
      for (let h = 0; h < 24; h++) {
        const hit = byHour.get(`${anchor}T${pad(h)}`);
        out.push({
          date: `${pad(h)}h`,
          // Hours with no submissions count as 0 (NOT `null`) so the line
          // runs unbroken 0→0→0 across the day — gaps read as "chart
          // broken", a 0 stretch reads as "no activity".
          attempts: hit?.attempts ?? 0,
          avg_score: hit?.avg_score ?? 0,
        });
      }
      return out;
    }
    const byDay = new Map(days.map((d) => [d.date.slice(0, 10), d]));
    if (usagePeriod === "week") {
      const out: Array<{ date: string; attempts: number; avg_score: number }> = [];
      for (let i = 0; i < 7; i++) {
        const day = addDaysIso(anchor, i);
        const hit = byDay.get(day);
        // 0–1 ratio → ×100 for the 0–100 axis.
        out.push({ date: day.slice(5), attempts: hit?.attempts ?? 0, avg_score: hit ? hit.avg_score * 100 : 0 });
      }
      return out;
    }
    // Tháng → one weighted bar per 7-day chunk of the rolling 28-day window
    // ending at the anchor (owner 2026-12-18, HCI default).
    return rollingWeekBuckets(anchor).map(({ label, from, to }) => {
      let attempts = 0;
      let weighted = 0;
      for (const [date, day] of byDay) {
        if (date >= from && date <= to) {
          attempts += day.attempts;
          weighted += day.avg_score * day.attempts;
        }
      }
      return {
        date: label,
        attempts,
        avg_score: attempts > 0 ? (weighted / attempts) * 100 : 0,
      };
    });
  }, [quiz.data, usagePeriod, usageIsHourly, anchor]);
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

  // F10 export-notes (MD/PDF/JSON) was REMOVED 2026-12-18 (owner request):
  // it folded highlights — which are capped at a max record count, unlike
  // quiz attempts and conversations — into one bundle, so the export could
  // silently misrepresent the data. Only the GDPR full export (F11) remains.

  return (
    <main className="mx-auto max-w-4xl px-6 pb-10 pt-4">
      <PortalNav />
      <header className="space-y-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Dashboard</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("web.dashboard.subtitle")}</p>
        </div>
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

      {/* Owner request 2026-12-18: the "Kỳ thống kê" from/to form was removed —
          the shared anchor picker inside each chart card now drives every
          stats-sourced card below. */}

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
              hint={t("web.dashboard.hintSelectedRange")}
              error={stats.isError}
              onRetry={() => void stats.refetch()}
            />
            <MetricCard
              label={t("web.dashboard.metricReadingTime")}
              value={formatDuration(stats.data?.total_reading_time_seconds ?? 0)}
              hint={t("web.dashboard.hintSelectedRange")}
              error={stats.isError}
              onRetry={() => void stats.refetch()}
            />
            <MetricCard
              label={t("web.dashboard.metricQuizScore")}
              value={`${Math.round((quiz.data?.overall.avg_score ?? 0) * 100)}%`}
              hint={t("web.dashboard.quizAttempts", { count: quiz.data?.overall.total_submitted ?? 0 })}
              error={quiz.isError}
              onRetry={() => void quiz.refetch()}
            />
          </>
        )}
      </section>

      <section className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Suspense
          fallback={
            <>
              <div className="rounded-lg border border-border bg-card p-4">
                <Skeleton className="h-48 w-full" />
              </div>
              <div className="rounded-lg border border-border bg-card p-4">
                <Skeleton className="h-48 w-full" />
              </div>
            </>
          }
        >
          <DashboardCharts
            usagePeriod={usagePeriod}
            setUsagePeriod={setUsagePeriod}
            anchor={anchor}
            setAnchor={setAnchor}
            usageIsHourly={usageIsHourly}
            usageLoading={usage.isLoading}
            quizLoading={quiz.isLoading}
            usageChart={usageChart}
            quizChart={quizChart}
          />
        </Suspense>
      </section>

      <section className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-lg border border-border bg-card p-4">
          <h2 className="text-sm font-semibold text-foreground">{t("web.dashboard.topDomainsTitle")}</h2>
          {stats.isLoading ? (
            <Skeleton className="mt-3 h-32" />
          ) : topDomains.length === 0 ? (
            <EmptyState className="mt-3" title={t("web.dashboard.topDomainsEmpty")} description={t("web.dashboard.topDomainsEmptyHint")} />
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
            <EmptyState className="mt-3" title={t("web.dashboard.recentDocsEmpty")} description={t("web.dashboard.recentDocsEmptyHint")} />
          ) : (
            <ul className="mt-3 space-y-2">
              {recent.map((doc) => (
                <li key={doc.id} className="flex items-baseline gap-2 text-sm">
                  <a
                    href={doc.page_url}
                    target="_blank"
                    rel="noreferrer"
                    title={doc.page_title ?? doc.page_url}
                    className="min-w-0 flex-1 truncate font-medium text-foreground underline"
                  >
                    {doc.page_title ?? doc.page_url}
                  </a>
                  <span className="shrink-0 text-muted-foreground">{formatDuration(doc.reading_time_seconds)}</span>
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
          {insights.isLoading || mySettings.isLoading ? (
            <Skeleton className="mt-3 h-32" />
          ) : insightRows.length === 0 ? (
            insightCandidates.length === 0 ? (
              <EmptyState className="mt-3" title={t("web.dashboard.insightsEmpty")} description={t("web.dashboard.insightsEmptyHint")} />
            ) : (
              // F09-C3: every BE row was filtered out (insufficient data).
              <EmptyState
                className="mt-3"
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
    </main>
  );
}

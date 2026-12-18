/**
 * The two dashboard chart cards (AI usage + quiz) — lazy-loaded by
 * OverviewPage (owner feedback 2026-12-16: recharts is a ~6 MB dev chunk;
 * keeping it out of the initial graph lets the dashboard paint its metric
 * cards, top domains, recent docs and history IMMEDIATELY, with the charts
 * streaming in right after). Receives already-fetched/derived data as props.
 */
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { useTranslation } from "react-i18next";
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
import { formatTokens, type UsageBucket } from "./usageChart";

export type DashboardUsagePeriod = "day" | "week" | "month";

export interface QuizChartPoint {
  date: string;
  attempts: number;
  /** Average score on the 0–100 axis (BE's 0–1 ratio × 100, done by OverviewPage). */
  avg_score: number;
}

interface DashboardChartsProps {
  usagePeriod: DashboardUsagePeriod;
  setUsagePeriod: Dispatch<SetStateAction<DashboardUsagePeriod>>;
  /** Owner request 2026-12-18: the picked time anchor (UTC YYYY-MM-DD) —
   * Ngày → that exact day, Tuần → week start, Tháng → any day inside the
   * picked month. Shared by both chart cards and the metric cards. */
  anchor: string;
  setAnchor: Dispatch<SetStateAction<string>>;
  /** True when the day view can render the BE's hourly buckets (anchor IS
   * today — the `hour` period is a rolling 24 h window). */
  usageIsHourly: boolean;
  usageLoading: boolean;
  quizLoading: boolean;
  usageChart: UsageBucket[];
  quizChart: QuizChartPoint[];
}

/** The anchor picker shown next to each Ngày/Tuần/Tháng toggle — a date
 * input in every mode (owner 2026-12-18: "ngày ta cho chọn 1 ngày nào,
 * tuần ta cho chọn bắt đầu từ ngày nào"; Tháng picks the day the rolling
 * 28-day window ENDS on). */
function AnchorPicker({
  usagePeriod,
  anchor,
  setAnchor,
}: {
  usagePeriod: DashboardUsagePeriod;
  anchor: string;
  setAnchor: (value: string) => void;
}): ReactNode {
  const { t } = useTranslation();
  return (
    <input
      type="date"
      aria-label={
        usagePeriod === "month"
          ? t("web.dashboard.anchorMonthLabel")
          : usagePeriod === "week"
            ? t("web.dashboard.anchorWeekLabel")
            : t("web.dashboard.anchorDayLabel")
      }
      value={anchor}
      onChange={(e) => {
        if (e.target.value) setAnchor(e.target.value);
      }}
      className="rounded-md border border-input bg-background px-2 py-1 text-xs text-foreground"
      data-rh-anchor-input
    />
  );
}

export default function DashboardCharts({
  usagePeriod,
  setUsagePeriod,
  anchor,
  setAnchor,
  usageIsHourly,
  usageLoading,
  quizLoading,
  usageChart,
  quizChart,
}: DashboardChartsProps) {
  const { t } = useTranslation();
  return (
    <>
      <div className="rounded-lg border border-border bg-card p-4" aria-label={t("web.dashboard.usageChartAria")}>
        {/* flex-wrap: on narrow cards the title and the picker+toggle row
            wrap instead of overflowing (UI fix 2026-12-18). */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <h2 className="text-sm font-semibold text-foreground">
            {t("web.dashboard.usageTitle", {
              unit:
                usagePeriod === "day"
                  ? t("web.dashboard.unitDay")
                  : usagePeriod === "week"
                    ? t("web.dashboard.unitWeek")
                    : t("web.dashboard.unitMonth"),
            })}
          </h2>
          {/* F08-C1 + owner 2026-12-16: shared Ngày/Tuần/Tháng toggle — the
              quiz chart on the right follows the same state. Owner 2026-12-18:
              the anchor picker (date / month input) sits next to the toggle. */}
          <div className="flex flex-wrap items-center gap-2">
            <AnchorPicker usagePeriod={usagePeriod} anchor={anchor} setAnchor={setAnchor} />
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
                variant={usagePeriod === "week" ? "secondary" : "ghost"}
                onClick={() => setUsagePeriod("week")}
              >
                {t("web.dashboard.unitWeek")}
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
        </div>
        {usageLoading ? (
          <Skeleton className="mt-3 h-40" />
        ) : usageChart.length === 0 ? (
          <p className="mt-6 text-sm text-muted-foreground" data-rh-usage-empty>
            {t("web.dashboard.usageEmpty")}
          </p>
        ) : (
          <>
            <div className="mt-3 h-40">
              <ResponsiveContainer width="100%" height="100%">
                {usagePeriod === "day" && usageIsHourly ? (
                  /* Ngày (hôm nay) → LINE over the rolling last 24 hours. A
                     picked PAST day falls through to the bar chart — the BE's
                     `hour` period cannot serve historical days. */
                  <LineChart data={usageChart}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                    <XAxis dataKey="bucket" tick={{ fontSize: 10 }} tickMargin={4} />
                    {/* Owner feedback 2026-12-16: recharts reserves a 60px Y
                        gutter by default — double what the token labels need —
                        which shoved the whole plot to the right. Pin a snug
                        width so the plot starts near the card edge. */}
                    <YAxis allowDecimals={false} width={44} tick={{ fontSize: 10 }} tickFormatter={(v: number) => formatTokens(v)} />
                    <ChartTooltip formatter={(value) => formatTokens(Number(value))} />
                    <Line type="monotone" dataKey="Gemini" stroke="#4285F4" dot={false} strokeWidth={2} isAnimationActive={false} />
                    <Line type="monotone" dataKey="OpenAI" stroke="#10a37f" dot={false} strokeWidth={2} isAnimationActive={false} />
                    <Line type="monotone" dataKey="Claude" stroke="#d97757" dot={false} strokeWidth={2} isAnimationActive={false} />
                    <Line type="monotone" dataKey="Other" stroke="#8b8b8b" dot={false} strokeWidth={2} isAnimationActive={false} />
                  </LineChart>
                ) : (
                  /* Tuần/Tháng → stacked per-provider BARS; each segment is
                      input+output tokens across that provider's models. */
                  <BarChart data={usageChart}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                    <XAxis dataKey="bucket" tick={{ fontSize: 10 }} tickMargin={4} />
                    <YAxis allowDecimals={false} width={44} tick={{ fontSize: 10 }} tickFormatter={(v: number) => formatTokens(v)} />
                    <ChartTooltip formatter={(value) => formatTokens(Number(value))} />
                    <Bar dataKey="Gemini" stackId="usage" fill="#4285F4" radius={[0, 0, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="OpenAI" stackId="usage" fill="#10a37f" isAnimationActive={false} />
                    <Bar dataKey="Claude" stackId="usage" fill="#d97757" isAnimationActive={false} />
                    <Bar dataKey="Other" stackId="usage" fill="#8b8b8b" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                )}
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
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <h2 className="text-sm font-semibold text-foreground">{t("web.dashboard.quizChartTitle")}</h2>
          {/* Same shared Ngày/Tuần/Tháng toggle + anchor picker as the usage
              chart — one state drives both cards (owner request 2026-12-16,
              picker added 2026-12-18). */}
          <div className="flex flex-wrap items-center gap-2">
            <AnchorPicker usagePeriod={usagePeriod} anchor={anchor} setAnchor={setAnchor} />
            <div className="flex gap-1" role="group" aria-label={t("web.dashboard.usageToggleAria")} data-rh-quiz-toggle>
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
                variant={usagePeriod === "week" ? "secondary" : "ghost"}
                onClick={() => setUsagePeriod("week")}
              >
                {t("web.dashboard.unitWeek")}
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
        </div>
        {quizLoading ? (
          <Skeleton className="mt-3 h-40" />
        ) : quizChart.length === 0 ? (
          <p className="mt-6 text-sm text-muted-foreground">{t("web.dashboard.quizEmpty")}</p>
        ) : (
          <div className="mt-3 h-40">
            <ResponsiveContainer width="100%" height="100%">
              {usagePeriod === "day" && usageIsHourly ? (
                /* Ngày (hôm nay) → LINE over the rolling last 24 hours
                   (hourly buckets, labels pre-formatted as `HHh` by quizChart). */
                <LineChart data={quizChart}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} tickMargin={4} />
                  {/* Owner UI fix 2026-12-18: same 44px Y gutter as the usage
                      chart so the two stacked plots' left edges ALIGN. */}
                  <YAxis domain={[0, 100]} width={44} tick={{ fontSize: 10 }} />
                  <ChartTooltip />
                  <Line type="monotone" dataKey="avg_score" className="stroke-primary" dot={false} strokeWidth={2} isAnimationActive={false} />
                </LineChart>
              ) : (
                /* Tuần (7 ngày từ mốc) / Tháng (các cột theo tuần trong tháng
                   đã chọn) → BARS. */
                <BarChart data={quizChart}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} tickMargin={4} />
                  <YAxis domain={[0, 100]} width={44} tick={{ fontSize: 10 }} />
                  <ChartTooltip />
                  <Bar dataKey="avg_score" className="fill-primary" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </>
  );
}

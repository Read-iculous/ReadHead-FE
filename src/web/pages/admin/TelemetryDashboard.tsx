/**
 * `/admin/telemetry` (§5.2, FE-21) — system health.
 * - Timeframe selector 24h/7d/30d.
 * - Request volume card, provider distribution pie, error rate with the
 *   OPTIONAL per-cause `error_breakdown` (429/401/504 — Live BE-27). A BE
 *   without the field renders ONLY the total rate — never fabricated zeros.
 * - `503 SERVICE_DEGRADED` (Redis outage): "Telemetry temporarily
 *   unavailable — try again", LAST fetched charts kept dimmed, MANUAL retry
 *   only — no crash, no auto-refetch loop; the rest of /admin stays live.
 * - Strict privacy isolation: aggregate counters only, zero user text.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip as ChartTooltip } from "recharts";
import { Button } from "@/shared/components/ui/button";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { fetchAdminTelemetry } from "@/web/services/adminService";
import { toApiErrorView } from "@/web/lib/errorMessages";
import { formatNumber } from "@/shared/i18n";
import type { TelemetryTimeframe } from "@/web/types/admin";

const TIMEFRAMES: readonly TelemetryTimeframe[] = ["24h", "7d", "30d"];
const PIE_COLORS = ["#6366f1", "#22c55e", "#f59e0b", "#ec4899", "#0ea5e9"];

const BREAKDOWN_LABELS = {
  rate_limit: "Rate limit (429)",
  unauthorized: "Unauthorized (401)",
  upstream_timeout: "Upstream timeout (504)",
} as const;

export function TelemetryDashboard(): ReactNode {
  const [timeframe, setTimeframe] = useState<TelemetryTimeframe>("24h");

  const query = useQuery({
    queryKey: ["admin", "telemetry", timeframe],
    queryFn: () => fetchAdminTelemetry(timeframe),
    // 503 keeps prior data (below); never hammer a degraded Redis.
    retry: false,
    refetchOnWindowFocus: false,
  });

  const degraded = query.isError && toApiErrorView(query.error).code === "SERVICE_DEGRADED";
  const telemetry = query.data;
  const hasBreakdown = telemetry?.error_breakdown !== undefined;
  const providerRows = telemetry
    ? Object.entries(telemetry.provider_split).map(([provider, count]) => ({ provider, count }))
    : [];

  return (
    <section aria-label="Telemetry hệ thống" className="mt-8">
      <div className="flex items-center gap-2" role="group" aria-label="Khung thời gian">
        {TIMEFRAMES.map((frame) => (
          <Button
            key={frame}
            size="sm"
            variant={timeframe === frame ? "default" : "outline"}
            onClick={() => setTimeframe(frame)}
          >
            {frame}
          </Button>
        ))}
      </div>

      {degraded ? (
        <div className="mt-6">
          <ErrorBanner
            title="Telemetry tạm thời không khả dụng — thử lại"
            description="Dịch vụ telemetry đang gián đoạn. Biểu đồ dưới đây là dữ liệu lần tải cuối (làm mờ)."
            onDismiss={() => void query.refetch()}
          />
        </div>
      ) : query.isError ? (
        <div className="mt-6">
          <ErrorBanner
            title="Không tải được telemetry"
            description={toApiErrorView(query.error).detail}
            onDismiss={() => void query.refetch()}
          />
        </div>
      ) : null}

      {query.isPending ? (
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      ) : telemetry ? (
        <div className={degraded ? "mt-6 space-y-6 opacity-60" : "mt-6 space-y-6"}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <MetricCard label="Tổng requests AI" value={formatNumber(telemetry.total_requests)} />
            <MetricCard label="Tỷ lệ lỗi" value={`${(telemetry.error_rate * 100).toFixed(1)}%`} />
            <MetricCard label="Độ trễ trung bình" value={`${Math.round(telemetry.avg_latency_ms)} ms`} />
          </div>

          {telemetry.total_requests === 0 ? (
            <EmptyState
              title="Chưa có AI request nào trong khung thời gian này"
              description="Số liệu sẽ xuất hiện khi người dùng bắt đầu sử dụng AI."
            />
          ) : (
            <>
              <div className="rounded-lg border border-border bg-card p-4">
                <h2 className="text-sm font-semibold text-foreground">Phân bố AI provider</h2>
                <div className="mt-3 h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={providerRows} dataKey="count" nameKey="provider" outerRadius={80} label>
                        {providerRows.map((row, index) => (
                          <Cell key={row.provider} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                        ))}
                      </Pie>
                      <ChartTooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-lg border border-border bg-card p-4">
                <h2 className="text-sm font-semibold text-foreground">Lỗi theo nguyên nhân</h2>
                {hasBreakdown ? (
                  <ul className="mt-3 space-y-2 text-sm">
                    {(Object.keys(BREAKDOWN_LABELS) as Array<keyof typeof BREAKDOWN_LABELS>).map((key) => (
                      <li key={key} className="flex items-center justify-between">
                        <span className="text-foreground">{BREAKDOWN_LABELS[key]}</span>
                        <span className="text-muted-foreground">
                          {((telemetry.error_breakdown?.[key] ?? 0) * 100).toFixed(1)}%
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-3 text-sm text-muted-foreground">
                    Chỉ có tổng tỷ lệ lỗi (chi tiết theo nguyên nhân chưa khả dụng trên máy chủ).
                  </p>
                )}
              </div>
            </>
          )}
          <p className="text-xs text-muted-foreground">
            Chỉ hiển thị số liệu tổng hợp — telemetry không bao giờ chứa nội dung đọc/prompt của người dùng.
          </p>
        </div>
      ) : null}
    </section>
  );
}

function MetricCard({ label, value }: { label: string; value: string }): ReactNode {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-foreground">{value}</p>
    </div>
  );
}

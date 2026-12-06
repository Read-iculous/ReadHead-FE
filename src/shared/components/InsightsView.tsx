import { translate as t, useInterfaceLanguage } from "@/shared/i18n";
import { useState } from "react";
import { BookOpen, Clock3, GraduationCap, Sparkles } from "lucide-react";
import { useResource } from "@/shared/hooks/useResource";
import type {
  QuizStats,
  ReadingInsights,
  ReadingStats,
  Usage,
} from "@/shared/types/api/library";
import { EmptyState, LoadingState } from "./FeatureUI";
import { ErrorNotice } from "./ErrorNotice";
interface InsightsViewProps {
  consent: boolean;
  onSettings: () => void;
}
export function InsightsView({ consent, onSettings }: InsightsViewProps) {
  useInterfaceLanguage();
  const [range, setRange] = useState(30);
  const end = new Date().toISOString().slice(0, 10);
  const start = new Date(Date.now() - (range - 1) * 86400000)
    .toISOString()
    .slice(0, 10);
  const params = `from=${start}&to=${end}`;
  const reading = useResource<ReadingStats>(`/reading/history/stats?${params}`);
  const quizzes = useResource<QuizStats>(`/quiz/stats?${params}`);
  const usage = useResource<Usage>(`/users/me/usage?period=month&${params}`);
  const insights = useResource<ReadingInsights>(
    `/users/me/reading-insights?${params}`,
    consent,
  );
  const requests =
    usage.data?.items.reduce((sum, item) => sum + item.request_count, 0) || 0;
  const tokens =
    usage.data?.items.reduce(
      (sum, item) => sum + item.input_tokens + item.output_tokens,
      0,
    ) || 0;
  return (
    <main className="feature-page">
      <div className="feature-heading">
        <p className="eyebrow">{t("MỖI NGÀY MỘT CHÚT")}</p>
        <h1>{t("Nhịp đọc của bạn")}</h1>
        <p>{t("Nhìn lại những gì bạn đã đọc và hiểu được.")}</p>
      </div>
      <div className="segmented" aria-label={t("Khoảng thống kê")}>
        {[7, 30, 90].map((days) => (
          <button
            key={days}
            aria-pressed={range === days}
            onClick={() => setRange(days)}
          >
            {days} {t("ngày")}
          </button>
        ))}
      </div>
      <p className="helper mb-3">
        {start} → {end} {t("· ngày UTC")}
      </p>
      <ErrorNotice
        error={reading.error || quizzes.error || usage.error || insights.error}
      />
      {reading.isPending || quizzes.isPending ? (
        <LoadingState label={t("Đang tổng hợp hành trình đọc…")} />
      ) : (
        <div className="metrics-grid">
          <Metric
            icon={BookOpen}
            value={String(reading.data?.articles_count ?? "—")}
            label={t("Bài đã lưu")}
          />
          <Metric
            icon={Clock3}
            value={
              reading.data
                ? String(
                    Math.round(reading.data.total_reading_time_seconds / 60),
                  )
                : "—"
            }
            label={t("Phút đọc đã ghi nhận")}
          />
          <Metric
            icon={GraduationCap}
            value={String(quizzes.data?.overall.total_submitted ?? "—")}
            label={t("Quiz hoàn thành")}
          />
          <Metric
            icon={Sparkles}
            value={
              quizzes.data?.overall.total_submitted
                ? `${Math.round(quizzes.data.overall.avg_score * 100)}%`
                : "—"
            }
            label={t("Đáp án đúng trung bình")}
          />
        </div>
      )}
      <section className="insight-section">
        <h2>{t("Điểm số theo ngày")}</h2>
        {quizzes.data?.days.length ? (
          <>
            <div
              className="score-chart"
              aria-label={t("Tỷ lệ trả lời đúng theo ngày")}
            >
              {quizzes.data.days.map((day) => (
                <div
                  className="score-column"
                  key={day.date}
                  title={t("{{date}}: {{score}}%, {{count}} bài", {
                    date: day.date,
                    score: Math.round(day.avg_score * 100),
                    count: day.attempts,
                  })}
                >
                  <span>{Math.round(day.avg_score * 100)}%</span>
                  <div>
                    <i
                      style={{ height: `${Math.max(2, day.avg_score * 100)}%` }}
                    />
                  </div>
                  <small>{day.date.slice(5)}</small>
                </div>
              ))}
            </div>
            <p className="helper">
              {t("Mỗi cột là tỷ lệ đúng trung bình của ngày có nộp quiz.")}
            </p>
          </>
        ) : (
          <EmptyState
            title={t("Tiến bộ bắt đầu từ lần thử đầu")}
            description={t("Hoàn thành một bài quiz để thấy kết quả tại đây.")}
          />
        )}
      </section>
      <section className="insight-section">
        <h2>{t("Bạn thường đọc ở đâu?")}</h2>
        {reading.data?.top_domains.length ? (
          reading.data.top_domains.map((item) => (
            <div className="domain-row" key={item.domain}>
              <span>{item.domain}</span>
              <strong>
                {item.visits} {t("lượt")}
              </strong>
              <small>
                {Math.round(item.reading_time_seconds / 60)} {t("phút")}
              </small>
            </div>
          ))
        ) : (
          <p className="helper mt-3">
            {t("Chưa có bài đọc được ghi nhận trong khoảng này.")}
          </p>
        )}
      </section>
      <section className="insight-section">
        <h2>{t("AI đã đồng hành thế nào?")}</h2>
        <div className="usage-summary">
          <strong>
            {requests.toLocaleString("vi")} <small>{t("yêu cầu")}</small>
          </strong>
          <span>{tokens.toLocaleString("vi")} token</span>
        </div>
        {usage.data?.items.map((item) => (
          <div
            className="domain-row"
            key={`${item.date}-${item.provider}-${item.model}`}
          >
            <span>
              <strong>{item.model}</strong>
              <small>
                {item.date} · {item.provider}
              </small>
            </span>
            <span>
              {item.request_count} {t("lượt")}
            </span>
          </div>
        ))}
        <p className="helper mt-3">
          {t(
            "Token là số lượng sử dụng, không phải chi phí. Bao gồm sử dụng trong chế độ riêng tư.",
          )}
        </p>
      </section>
      <section className="insight-section">
        <h2>{t("Góc nhìn cá nhân hóa")}</h2>
        {!consent ? (
          <div className="soft-card">
            <p>
              {t(
                "Bật đồng ý cá nhân hóa để xem tín hiệu độ khó theo nguồn đọc.",
              )}
            </p>
            <button className="text-link mt-3" onClick={onSettings}>
              {t("Quản lý trong cài đặt →")}
            </button>
          </div>
        ) : insights.isPending ? (
          <LoadingState />
        ) : !insights.data?.items.length ? (
          <p className="helper mt-3">
            {t(
              "Chưa đủ hoạt động để đưa ra nhận xét. Hãy tiếp tục đọc và thử quiz.",
            )}
          </p>
        ) : (
          insights.data.items.map((item) => (
            <div className="domain-insight" key={item.domain}>
              <strong>{item.domain}</strong>
              <span className="tag">
                {
                  {
                    none: t("Chưa có tín hiệu khó"),
                    low: t("Độ khó thấp"),
                    medium: t("Có thể cần hỗ trợ"),
                    high: t("Nên ôn lại"),
                  }[item.difficulty_signal]
                }
              </span>
              <p>
                {item.has_sufficient_data
                  ? t("Xu hướng: {{trend}}.", {
                      trend: {
                        improving: t("đang tiến bộ"),
                        stable: t("ổn định"),
                        declining: t("đang giảm"),
                      }[item.quiz_trend],
                    })
                  : t("Mẫu còn ít; chưa nên kết luận.")}{" "}
                {item.sample_size} {t("mẫu quiz.")}
              </p>
            </div>
          ))
        )}
      </section>
    </main>
  );
}
function Metric({
  icon: Icon,
  value,
  label,
}: {
  icon: typeof BookOpen;
  value: string;
  label: string;
}) {
  useInterfaceLanguage();
  return (
    <article className="metric-card">
      <Icon size={18} />
      <strong>{value}</strong>
      <span>{label}</span>
    </article>
  );
}

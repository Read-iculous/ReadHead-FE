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
        <p className="eyebrow">MỖI NGÀY MỘT CHÚT</p>
        <h1>Nhịp đọc của bạn</h1>
        <p>Nhìn lại những gì bạn đã đọc và hiểu được.</p>
      </div>
      <div className="segmented" aria-label="Khoảng thống kê">
        {[7, 30, 90].map((days) => (
          <button
            key={days}
            aria-pressed={range === days}
            onClick={() => setRange(days)}
          >
            {days} ngày
          </button>
        ))}
      </div>
      <p className="helper mb-3">
        {start} → {end} · ngày UTC
      </p>
      <ErrorNotice
        error={reading.error || quizzes.error || usage.error || insights.error}
      />
      {reading.isPending || quizzes.isPending ? (
        <LoadingState label="Đang tổng hợp hành trình đọc…" />
      ) : (
        <div className="metrics-grid">
          <Metric
            icon={BookOpen}
            value={String(reading.data?.articles_count ?? "—")}
            label="Bài đã lưu"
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
            label="Phút đọc đã ghi nhận"
          />
          <Metric
            icon={GraduationCap}
            value={String(quizzes.data?.overall.total_submitted ?? "—")}
            label="Quiz hoàn thành"
          />
          <Metric
            icon={Sparkles}
            value={
              quizzes.data?.overall.total_submitted
                ? `${Math.round(quizzes.data.overall.avg_score * 100)}%`
                : "—"
            }
            label="Đáp án đúng trung bình"
          />
        </div>
      )}
      <section className="insight-section">
        <h2>Điểm số theo ngày</h2>
        {quizzes.data?.days.length ? (
          <>
            <div
              className="score-chart"
              aria-label="Tỷ lệ trả lời đúng theo ngày"
            >
              {quizzes.data.days.map((day) => (
                <div
                  className="score-column"
                  key={day.date}
                  title={`${day.date}: ${Math.round(day.avg_score * 100)}%, ${day.attempts} bài`}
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
              Mỗi cột là tỷ lệ đúng trung bình của ngày có nộp quiz.
            </p>
          </>
        ) : (
          <EmptyState
            title="Tiến bộ bắt đầu từ lần thử đầu"
            description="Hoàn thành một bài quiz để thấy kết quả tại đây."
          />
        )}
      </section>
      <section className="insight-section">
        <h2>Bạn thường đọc ở đâu?</h2>
        {reading.data?.top_domains.length ? (
          reading.data.top_domains.map((item) => (
            <div className="domain-row" key={item.domain}>
              <span>{item.domain}</span>
              <strong>{item.visits} lượt</strong>
              <small>{Math.round(item.reading_time_seconds / 60)} phút</small>
            </div>
          ))
        ) : (
          <p className="helper mt-3">
            Chưa có bài đọc được ghi nhận trong khoảng này.
          </p>
        )}
      </section>
      <section className="insight-section">
        <h2>AI đã đồng hành thế nào?</h2>
        <div className="usage-summary">
          <strong>
            {requests.toLocaleString("vi")} <small>yêu cầu</small>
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
            <span>{item.request_count} lượt</span>
          </div>
        ))}
        <p className="helper mt-3">
          Token là số lượng sử dụng, không phải chi phí. Bao gồm sử dụng trong
          chế độ riêng tư.
        </p>
      </section>
      <section className="insight-section">
        <h2>Góc nhìn cá nhân hóa</h2>
        {!consent ? (
          <div className="soft-card">
            <p>Bật đồng ý cá nhân hóa để xem tín hiệu độ khó theo nguồn đọc.</p>
            <button className="text-link mt-3" onClick={onSettings}>
              Quản lý trong cài đặt →
            </button>
          </div>
        ) : insights.isPending ? (
          <LoadingState />
        ) : !insights.data?.items.length ? (
          <p className="helper mt-3">
            Chưa đủ hoạt động để đưa ra nhận xét. Hãy tiếp tục đọc và thử quiz.
          </p>
        ) : (
          insights.data.items.map((item) => (
            <div className="domain-insight" key={item.domain}>
              <strong>{item.domain}</strong>
              <span className="tag">
                {
                  {
                    none: "Chưa có tín hiệu khó",
                    low: "Độ khó thấp",
                    medium: "Có thể cần hỗ trợ",
                    high: "Nên ôn lại",
                  }[item.difficulty_signal]
                }
              </span>
              <p>
                {item.has_sufficient_data
                  ? `Xu hướng: ${{ improving: "đang tiến bộ", stable: "ổn định", declining: "đang giảm" }[item.quiz_trend]}.`
                  : "Mẫu còn ít; chưa nên kết luận."}{" "}
                {item.sample_size} mẫu quiz.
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
  return (
    <article className="metric-card">
      <Icon size={18} />
      <strong>{value}</strong>
      <span>{label}</span>
    </article>
  );
}

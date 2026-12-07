import { translate as t, useInterfaceLanguage } from "@/shared/i18n";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Activity, Search } from "lucide-react";
import { useResource, useRefreshResources } from "@/shared/hooks/useResource";
import { api } from "@/shared/services/apiClient";
import type { PageData } from "@/shared/types/api/library";
import { Button } from "./ui/button";
import { ConfirmDialog } from "./ui/dialog";
import { ErrorNotice } from "./ErrorNotice";
import { dateLabel, EmptyState, LoadingState, Pagination } from "./FeatureUI";
interface AdminUser {
  id: string;
  email: string;
  full_name: string | null;
  role: string;
  status: string;
  created_at: string;
}
interface Telemetry {
  total_requests: number;
  provider_split: Record<string, number>;
  error_rate: number;
  avg_latency_ms: number;
  error_breakdown: Record<string, number>;
}
interface Audit {
  id: string;
  actor_user_id: string;
  target_user_id: string | null;
  action: string;
  created_at: string;
  request_id: string | null;
}
interface AdminFeedback {
  id: string;
  message_id: string;
  rating: string;
  report_reason: string | null;
  comment: string | null;
  created_at: string;
}
export function AdminPanel({ currentUserId }: { currentUserId: string }) {
  useInterfaceLanguage();
  const [view, setView] = useState("telemetry");
  const [timeframe, setTimeframe] = useState("24h");
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [searchDraft, setSearchDraft] = useState("");
  const [auditAction, setAuditAction] = useState("");
  const [change, setChange] = useState<{
    user: AdminUser;
    status: string;
  } | null>(null);
  const refresh = useRefreshResources();
  const telemetry = useResource<Telemetry>(
    `/admin/telemetry?timeframe=${timeframe}`,
    view === "telemetry",
  );
  const users = useResource<PageData<AdminUser>>(
    `/admin/users?page=${page}&page_size=15&search=${encodeURIComponent(search)}${status ? `&status=${status}` : ""}`,
    view === "users",
  );
  const feedback = useResource<PageData<AdminFeedback>>(
    `/admin/feedback?page=${page}&page_size=15`,
    view === "feedback",
  );
  const audit = useResource<PageData<Audit>>(
    `/admin/audit-logs?page=${page}&page_size=15${auditAction ? `&action=${auditAction}` : ""}`,
    view === "audit",
  );
  const mutation = useMutation({
    mutationFn: ({ user, status: next }: { user: AdminUser; status: string }) =>
      api(`/admin/users/${user.id}/status`, {
        method: "PATCH",
        json: { status: next },
      }),
    onSuccess: () => {
      setChange(null);
      return refresh();
    },
  });
  const active =
    view === "users" ? users : view === "feedback" ? feedback : audit;
  return (
    <section className="settings-card">
      <div className="section-title">
        <Activity size={20} />
        <div>
          <h2>{t("Không gian quản trị")}</h2>
          <p>{t("Chỉ hiển thị với tài khoản có vai trò quản trị viên.")}</p>
        </div>
      </div>
      <div className="segmented" aria-label={t("Mục quản trị")}>
        {[
          ["telemetry", t("Vận hành")],
          ["users", t("Người dùng")],
          ["feedback", t("Phản hồi")],
          ["audit", t("Nhật ký")],
        ].map(([value, label]) => (
          <button
            key={value}
            aria-pressed={view === value}
            onClick={() => {
              setView(value);
              setPage(1);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <ErrorNotice
        error={
          mutation.error ||
          (view === "telemetry" ? telemetry.error : active.error)
        }
      />
      {view === "telemetry" ? (
        <>
          <select
            aria-label={t("Thời gian vận hành")}
            value={timeframe}
            onChange={(event) => setTimeframe(event.target.value)}
          >
            <option value="24h">{t("24 giờ")}</option>
            <option value="7d">{t("7 ngày")}</option>
            <option value="30d">{t("30 ngày")}</option>
          </select>
          {telemetry.isPending ? (
            <LoadingState />
          ) : (
            telemetry.data && (
              <>
                <div className="metrics-grid mt-4">
                  <div className="metric-card">
                    <strong>{telemetry.data.total_requests}</strong>
                    <span>{t("Yêu cầu")}</span>
                  </div>
                  <div className="metric-card">
                    <strong>
                      {(telemetry.data.error_rate * 100).toFixed(1)}%
                    </strong>
                    <span>{t("Tỷ lệ lỗi")}</span>
                  </div>
                  <div className="metric-card">
                    <strong>
                      {Math.round(telemetry.data.avg_latency_ms)} ms
                    </strong>
                    <span>{t("Độ trễ trung bình")}</span>
                  </div>
                </div>
                {Object.entries(telemetry.data.provider_split).map(
                  ([provider, share]) => (
                    <div className="domain-row" key={provider}>
                      <span>{provider}</span>
                      <b>{(share * 100).toFixed(1)}%</b>
                    </div>
                  ),
                )}
                {Object.entries(telemetry.data.error_breakdown).map(
                  ([kind, share]) => (
                    <div className="domain-row" key={kind}>
                      <span>
                        {{
                          rate_limit: t("Giới hạn lượt gọi"),
                          unauthorized: t("Lỗi xác thực"),
                          upstream_timeout: t("Nhà cung cấp hết thời gian"),
                        }[kind] || kind}
                      </span>
                      <b>{(share * 100).toFixed(1)}%</b>
                    </div>
                  ),
                )}
              </>
            )
          )}
        </>
      ) : (
        <>
          {view === "users" && (
            <>
              <form
                className="search-field"
                onSubmit={(event) => {
                  event.preventDefault();
                  setSearch(searchDraft.trim());
                  setPage(1);
                }}
              >
                <Search size={15} />
                <input
                  aria-label={t("Tìm người dùng")}
                  placeholder={t("Tên hoặc email")}
                  value={searchDraft}
                  maxLength={255}
                  onChange={(event) => setSearchDraft(event.target.value)}
                />
                <Button variant="ghost" size="small">
                  {t("Tìm")}
                </Button>
              </form>
              <select
                aria-label={t("Trạng thái tài khoản")}
                value={status}
                onChange={(event) => {
                  setStatus(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">{t("Mọi trạng thái")}</option>
                <option value="active">{t("Đang hoạt động")}</option>
                <option value="suspended">{t("Tạm khóa")}</option>
                <option value="banned">{t("Bị cấm")}</option>
              </select>
            </>
          )}
          {view === "audit" && (
            <select
              aria-label={t("Loại hoạt động")}
              value={auditAction}
              onChange={(event) => {
                setAuditAction(event.target.value);
                setPage(1);
              }}
            >
              <option value="">{t("Mọi hoạt động")}</option>
              <option value="user_status_changed">{t("Đổi trạng thái")}</option>
              <option value="password_reset_link_sent">
                {t("Gửi liên kết đặt lại mật khẩu")}
              </option>
              <option value="role_promoted_cli">
                {t("Đổi vai trò qua CLI")}
              </option>
            </select>
          )}
          {active.isPending ? (
            <LoadingState />
          ) : !active.data?.items.length && !active.isError ? (
            <EmptyState
              title={t("Chưa có dữ liệu")}
              description={t("Nội dung phù hợp sẽ xuất hiện ở đây.")}
            />
          ) : null}
          {view === "users" &&
            users.data?.items.map((item) => (
              <article className="admin-user" key={item.id}>
                <div>
                  <strong>{item.full_name || item.email}</strong>
                  <p>{item.email}</p>
                  <span className="tag">{item.role}</span>
                </div>
                <select
                  aria-label={t("Trạng thái {{email}}", { email: item.email })}
                  value={item.status}
                  disabled={item.id === currentUserId || mutation.isPending}
                  onChange={(event) =>
                    setChange({ user: item, status: event.target.value })
                  }
                >
                  <option value="active">{t("Hoạt động")}</option>
                  <option value="suspended">{t("Tạm khóa")}</option>
                  <option value="banned">{t("Cấm")}</option>
                </select>
              </article>
            ))}
          {view === "feedback" &&
            feedback.data?.items.map((item) => (
              <article className="admin-log" key={item.id}>
                <span className="tag">
                  {item.rating === "helpful" ? t("Hữu ích") : t("Chưa hữu ích")}
                </span>
                <strong>{item.report_reason || t("Đánh giá phản hồi")}</strong>
                {item.comment && <p>{item.comment}</p>}
                <small>{dateLabel(item.created_at)}</small>
              </article>
            ))}
          {view === "audit" &&
            audit.data?.items.map((item) => (
              <article className="admin-log" key={item.id}>
                <strong>
                  {{
                    user_status_changed: t("Thay đổi trạng thái người dùng"),
                    password_reset_link_sent: t(
                      "Gửi liên kết đặt lại mật khẩu",
                    ),
                    role_promoted_cli: t("Thay đổi vai trò qua CLI"),
                  }[item.action] || item.action}
                </strong>
                <p>
                  {t("Người thực hiện:")} {item.actor_user_id}
                </p>
                <p>
                  {t("Đối tượng:")} {item.target_user_id || "—"}
                </p>
                <small>
                  {dateLabel(item.created_at)} · {item.request_id}
                </small>
              </article>
            ))}
          {active.data && (
            <Pagination
              page={page}
              pages={active.data.total_pages}
              total={active.data.total}
              onPage={setPage}
            />
          )}
        </>
      )}
      <ConfirmDialog
        open={Boolean(change)}
        onOpenChange={(open) => {
          if (!open) setChange(null);
        }}
        title={t("Thay đổi quyền truy cập?")}
        description={t(
          "{{email}} sẽ chuyển sang trạng thái {{status}}. Thay đổi có hiệu lực ngay.",
          { email: change?.user.email || "", status: change?.status || "" },
        )}
      >
        <ErrorNotice error={mutation.error} />
        <div className="dialog-actions">
          <Button variant="outline" onClick={() => setChange(null)}>
            {t("Hủy")}
          </Button>
          <Button
            disabled={mutation.isPending}
            onClick={() => change && mutation.mutate(change)}
          >
            {t("Xác nhận thay đổi")}
          </Button>
        </div>
      </ConfirmDialog>
    </section>
  );
}

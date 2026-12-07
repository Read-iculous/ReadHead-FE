import { translate as t, useInterfaceLanguage } from "@/shared/i18n";
import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Download,
  LogOut,
  ShieldCheck,
  Trash2,
  UserRound,
} from "lucide-react";
import { api } from "@/shared/services/apiClient";
import { clearSession } from "@/shared/services/session";
import { useWorkspaceStore } from "@/shared/stores/workspaceStore";
import { useAuthStore } from "@/shared/stores/authStore";
import { API_ORIGIN } from "@/shared/services/config";
import type {
  Envelope,
  Settings,
  SettingsPatch,
  User,
} from "@/shared/types/api";
import { Button } from "./ui/button";
import { ConfirmDialog } from "./ui/dialog";
import { ErrorNotice } from "./ErrorNotice";
interface PreferencesProps {
  value: Settings;
  busy: boolean;
  onSave: (value: Omit<SettingsPatch, "version">) => void;
}
export function ReadingPreferences({ value, busy, onSave }: PreferencesProps) {
  useInterfaceLanguage();
  const [profile, setProfile] = useState(value.accessibility_profile);
  const [level, setLevel] = useState(value.explanation_level);
  const [proactive, setProactive] = useState(
    value.proactive_assistance_enabled,
  );
  const [sensitivity, setSensitivity] = useState(value.proactive_sensitivity);
  useEffect(() => {
    setProfile(value.accessibility_profile);
    setLevel(value.explanation_level);
    setProactive(value.proactive_assistance_enabled);
    setSensitivity(value.proactive_sensitivity);
  }, [value]);
  return (
    <>
      <section className="settings-card">
        <div className="section-title">
          <span className="item-icon">Aa</span>
          <div>
            <h2>{t("Một nhịp đọc dễ chịu hơn")}</h2>
            <p>{t("Điều chỉnh cách hiển thị nội dung trên bài viết.")}</p>
          </div>
        </div>
        <form
          className="form-stack"
          onSubmit={(event) => {
            event.preventDefault();
            onSave({
              accessibility_profile: profile,
              explanation_level: level,
              proactive_assistance_enabled: proactive,
              proactive_sensitivity: sensitivity,
            });
          }}
        >
          <label htmlFor="explanation-level">{t("Cách AI giải thích")}</label>
          <select
            id="explanation-level"
            value={level}
            onChange={(event) => setLevel(event.target.value as typeof level)}
          >
            <option value="simple">{t("Đơn giản · dễ tiếp cận")}</option>
            <option value="standard">{t("Cân bằng · đủ chi tiết")}</option>
            <option value="expert">
              {t("Chuyên sâu · thuật ngữ chuyên môn")}
            </option>
          </select>
          <label htmlFor="font-size">
            {t("Cỡ chữ bài đọc:")} {profile.font_size_delta >= 0 ? "+" : ""}
            {profile.font_size_delta}px
          </label>
          <input
            type="range"
            id="font-size"
            min={-8}
            max={24}
            step={1}
            value={profile.font_size_delta}
            onChange={(event) =>
              setProfile({
                ...profile,
                font_size_delta: Number(event.target.value),
              })
            }
          />
          <label htmlFor="line-spacing">
            {t("Giãn dòng:")} {profile.line_spacing}
          </label>
          <input
            id="line-spacing"
            type="range"
            min={1}
            max={3}
            step={0.1}
            value={profile.line_spacing}
            onChange={(event) =>
              setProfile({
                ...profile,
                line_spacing: Number(event.target.value),
              })
            }
          />
          <Toggle
            label={t("Phông chữ hỗ trợ đọc")}
            description={t("Dùng phông hỗ trợ và khoảng cách chữ thoáng hơn.")}
            checked={profile.dyslexia_font}
            onChange={(checked) =>
              setProfile({ ...profile, dyslexia_font: checked })
            }
          />
          <Toggle
            label={t("Nhấn nét đầu từ")}
            description={t("Làm đậm một phần từ để dẫn mắt khi đọc (Bionic).")}
            checked={profile.bionic_reading}
            onChange={(checked) =>
              setProfile({ ...profile, bionic_reading: checked })
            }
          />
          <Toggle
            label={t("Tương phản cao")}
            description={t("Chữ đậm màu trên nền trắng trong vùng bài viết.")}
            checked={profile.high_contrast}
            onChange={(checked) =>
              setProfile({ ...profile, high_contrast: checked })
            }
          />
          <div
            className="reading-preview"
            style={{
              fontSize: `${16 + profile.font_size_delta}px`,
              lineHeight: profile.line_spacing,
              fontFamily: profile.dyslexia_font
                ? "OpenDyslexic, Verdana, sans-serif"
                : undefined,
              color: profile.high_contrast ? "#000" : undefined,
            }}
          >
            <span className="eyebrow">{t("XEM TRƯỚC")}</span>
            <p>
              {profile.bionic_reading ? (
                <>
                  <b>{t("Đọc")}</b> <b>{t("chậ")}</b>
                  {t("m một chút,")}
                  <b>{t("hiể")}</b>
                  {t("u sâu hơn một chút. Mỗi")}
                  <b>tra</b>
                  {t("ng sách là một góc nhìn mới.")}
                </>
              ) : (
                t(
                  "Đọc chậm một chút, hiểu sâu hơn một chút. Mỗi trang sách là một góc nhìn mới.",
                )
              )}
            </p>
          </div>
          <Toggle
            label={t("Gợi ý khi đọc")}
            description={t(
              "Cho phép kiểm tra đoạn bạn dừng đọc lâu trên trang. Đoạn văn được gửi tới AI khi đủ thời gian; có thể tắt bất cứ lúc nào.",
            )}
            checked={proactive}
            onChange={setProactive}
          />
          <label htmlFor="proactive-sensitivity">{t("Tần suất gợi ý")}</label>
          <select
            id="proactive-sensitivity"
            disabled={!proactive}
            value={sensitivity}
            onChange={(event) =>
              setSensitivity(event.target.value as typeof sensitivity)
            }
          >
            <option value="low">{t("Ít · dừng ít nhất 45 giây")}</option>
            <option value="medium">{t("Vừa · dừng ít nhất 25 giây")}</option>
            <option value="high">{t("Nhiều · dừng ít nhất 15 giây")}</option>
          </select>
          <p className="helper">
            {t(
              "Nhấn lưu để kích hoạt gợi ý trên trình duyệt này. Gợi ý tự động tạm dừng trong chế độ riêng tư.",
            )}
          </p>
          <Button disabled={busy}>{t("Lưu trải nghiệm đọc")}</Button>
        </form>
      </section>
    </>
  );
}
export function PrivacyPreferences({ value, busy, onSave }: PreferencesProps) {
  useInterfaceLanguage();
  const [domains, setDomains] = useState(value.blacklisted_domains.join("\n"));
  useEffect(
    () => setDomains(value.blacklisted_domains.join("\n")),
    [value.blacklisted_domains],
  );
  return (
    <section className="settings-card">
      <div className="section-title">
        <ShieldCheck size={20} />
        <div>
          <h2>{t("Quyền kiểm soát thuộc về bạn")}</h2>
          <p>{t("Chọn dữ liệu nào được sử dụng để hỗ trợ việc đọc.")}</p>
        </div>
      </div>
      <Toggle
        label={t("Cá nhân hóa nhận xét")}
        description={t(
          "Cho phép phân tích kết quả quiz và tần suất hỏi AI theo nguồn đọc để nhận xét độ khó.",
        )}
        checked={value.personalization_consent}
        disabled={busy}
        onChange={(checked) => onSave({ personalization_consent: checked })}
      />
      <form
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          const values = [
            ...new Set(
              domains
                .split(/[\n,]+/)
                .map((domain) => domain.trim().toLowerCase())
                .filter(Boolean),
            ),
          ];
          onSave({ blacklisted_domains: values });
        }}
      >
        <label htmlFor="blocked-domains">
          {t("Không hỗ trợ trên các tên miền")}
        </label>
        <textarea
          id="blocked-domains"
          rows={5}
          value={domains}
          onChange={(event) => setDomains(event.target.value)}
          placeholder={"mail.google.com\n*.nganhang.vn"}
        />
        <p className="helper">
          {t(
            "Mỗi dòng một tên miền, tối đa 100. Không nhập https:// hoặc đường dẫn.",
          )}
        </p>
        <Button disabled={busy}>{t("Lưu danh sách chặn")}</Button>
      </form>
    </section>
  );
}
export function Toggle({
  label,
  description,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  useInterfaceLanguage();
  return (
    <label className="toggle-row">
      <span>
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}
export function AccountPanel({ user }: { user: User }) {
  useInterfaceLanguage();
  const server =
    useAuthStore((state) => state.session?.apiOrigin) || API_ORIGIN;
  const [name, setName] = useState(user.full_name || "");
  const [notice, setNotice] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const client = useQueryClient();
  const profile = useMutation({
    mutationFn: () =>
      api("/users/me", { method: "PATCH", json: { full_name: name.trim() } }),
    onSuccess: () => {
      setNotice(t("Đã lưu tên hiển thị."));
      return client.invalidateQueries({ queryKey: ["user"] });
    },
  });
  const exportData = useMutation({
    mutationFn: async () => {
      const result = await api<Envelope<unknown>>("/users/me/export");
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(result, null, 2)], {
          type: "application/json",
        }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `readhead-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    },
    onSuccess: () => setNotice(t("Đã tải bản sao dữ liệu dạng JSON.")),
  });
  const changePassword = useMutation({
    mutationFn: () =>
      api("/users/me/password", {
        method: "PATCH",
        json: { current_password: currentPassword, new_password: newPassword },
      }),
    onSuccess: () => {
      setCurrentPassword("");
      setNewPassword("");
      setNotice(t("Đã đổi mật khẩu."));
    },
  });
  const remove = useMutation({
    mutationFn: () =>
      api("/users/me", {
        method: "DELETE",
        json: {
          confirmation: "DELETE_ACCOUNT",
          ...(password ? { password } : {}),
        },
      }),
    onSuccess: async () => {
      useWorkspaceStore.getState().reset(null);
      await clearSession();
    },
  });
  return (
    <>
      {notice && (
        <p className="notice notice-success" role="status">
          <Check size={16} />
          {notice}
        </p>
      )}
      <ErrorNotice
        error={profile.error || exportData.error || changePassword.error}
      />
      <section className="settings-card">
        <div className="section-title">
          <UserRound size={20} />
          <div>
            <h2>{t("Hồ sơ của bạn")}</h2>
            <p>
              {user.email.endsWith("@profiles.readhead.invalid")
                ? t("Hồ sơ theo tên · không cần email")
                : user.email}
            </p>
          </div>
        </div>
        <form
          className="form-stack"
          onSubmit={(event) => {
            event.preventDefault();
            profile.mutate();
          }}
        >
          <label htmlFor="display-name">{t("Tên hiển thị")}</label>
          <input
            id="display-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={150}
            required
          />
          <Button disabled={profile.isPending || !name.trim()}>
            {t("Lưu hồ sơ")}
          </Button>
        </form>
        <p className="helper mt-4">
          {t("Máy chủ:")}
          <span className="break-all">{server}</span>
        </p>
        <details className="profile-recovery mt-3">
          <summary>{t("Mã khôi phục hồ sơ")}</summary>
          <p className="helper mt-2">
            {t(
              "Lưu mã này nếu đổi trình duyệt hoặc máy tính. Giữ mã riêng: ai có mã và địa chỉ máy chủ có thể mở hồ sơ trong chế độ hiện tại.",
            )}
          </p>
          <code className="break-all text-xs block my-3">{user.id}</code>
          <Button
            variant="outline"
            size="small"
            onClick={() => {
              void navigator.clipboard
                .writeText(user.id)
                .then(() =>
                  setNotice(
                    t(
                      "Đã sao chép mã hồ sơ. Lưu cùng địa chỉ máy chủ để khôi phục.",
                    ),
                  ),
                )
                .catch(() =>
                  setNotice(t("Bạn có thể chọn và sao chép mã hồ sơ ở trên.")),
                );
            }}
          >
            {t("Sao chép mã hồ sơ")}
          </Button>
        </details>
        <Button
          variant="outline"
          className="mt-3"
          onClick={() => {
            useWorkspaceStore.getState().reset(null);
            void clearSession();
          }}
        >
          <LogOut size={15} />
          {t("Đổi hồ sơ")}
        </Button>
      </section>
      <section className="settings-card">
        <h2>{t("Một bản sao, do bạn giữ")}</h2>
        <p className="muted text-sm mt-2 mb-4">
          {t(
            "Xuất hồ sơ, thiết lập, lịch sử, ghi chú, hội thoại, quiz và đánh giá. API key không nằm trong bản xuất.",
          )}
        </p>
        <Button
          variant="outline"
          disabled={exportData.isPending}
          onClick={() => exportData.mutate()}
        >
          <Download size={15} />
          {exportData.isPending
            ? t("Đang chuẩn bị dữ liệu…")
            : t("Tải dữ liệu của tôi")}
        </Button>
      </section>
      <details className="settings-card">
        <summary>{t("Thiết lập tài khoản nâng cao")}</summary>
        <p className="helper mt-3">
          {t(
            "Dành cho tài khoản backend có mật khẩu. Kết nối extension hiện tại dùng User ID.",
          )}
        </p>
        <form
          className="form-stack mt-3"
          onSubmit={(event) => {
            event.preventDefault();
            changePassword.mutate();
          }}
        >
          <label htmlFor="current-password">{t("Mật khẩu hiện tại")}</label>
          <input
            id="current-password"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            required
            maxLength={72}
          />
          <label htmlFor="new-password">{t("Mật khẩu mới")}</label>
          <input
            id="new-password"
            type="password"
            autoComplete="new-password"
            minLength={8}
            maxLength={72}
            required
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
          />
          <Button variant="outline" disabled={changePassword.isPending}>
            {t("Đổi mật khẩu")}
          </Button>
        </form>
      </details>
      <section className="settings-card danger-card">
        <h2>{t("Xóa tài khoản")}</h2>
        <p className="muted text-sm mt-2 mb-4">
          {t(
            "Xóa tài khoản cùng dữ liệu cá nhân. Hành động này không thể hoàn tác.",
          )}
        </p>
        <Button variant="outline" onClick={() => setDeleteOpen(true)}>
          <Trash2 size={15} />
          {t("Yêu cầu xóa tài khoản")}
        </Button>
      </section>
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t("Xóa vĩnh viễn tài khoản?")}
        description={t(
          "Hãy tải bản sao dữ liệu trước khi tiếp tục. Nhập XÓA để xác nhận ý định của bạn.",
        )}
      >
        <form
          className="form-stack mt-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (confirmation === t("XÓA")) remove.mutate();
          }}
        >
          <label htmlFor="delete-confirmation">{t("Nhập XÓA")}</label>
          <input
            id="delete-confirmation"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            autoComplete="off"
          />
          <label htmlFor="delete-password">
            {t("Mật khẩu (nếu tài khoản có mật khẩu)")}
          </label>
          <input
            id="delete-password"
            type="password"
            value={password}
            maxLength={72}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
          />
          <ErrorNotice error={remove.error} />
          <Button
            variant="destructive"
            disabled={confirmation !== t("XÓA") || remove.isPending}
          >
            {t("Xóa vĩnh viễn")}
          </Button>
        </form>
      </ConfirmDialog>
    </>
  );
}

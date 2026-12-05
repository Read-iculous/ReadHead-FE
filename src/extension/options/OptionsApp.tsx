import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  Check,
  KeyRound,
  ShieldCheck,
  Trash2,
  UserRound,
  Settings2,
  Activity,
  RefreshCw,
} from "lucide-react";
import { AppProvider } from "@/shared/components/AppProvider";
import { Button } from "@/shared/components/ui/button";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { useAccount } from "@/shared/hooks/useAccount";
import { api } from "@/shared/services/apiClient";
import {
  MODEL_OPTIONS,
  isExtension,
  API_ORIGIN,
} from "@/shared/services/config";
import { useAuthStore } from "@/shared/stores/authStore";
import {
  ReadingPreferences,
  PrivacyPreferences,
  AccountPanel,
} from "@/shared/components/SettingsPanels";
import { AdminPanel } from "@/shared/components/AdminPanel";
import { SyncStatus } from "@/shared/components/SyncStatus";
import type {
  Envelope,
  Language,
  Provider,
  Settings,
  SettingsPatch,
} from "@/shared/types/api";

function Options() {
  const account = useAccount();
  const server =
    useAuthStore((state) => state.session?.apiOrigin) || API_ORIGIN;
  const client = useQueryClient();
  const [provider, setProvider] = useState<Provider>("gemini");
  const [secret, setSecret] = useState("");
  const [model, setModel] = useState<string>(MODEL_OPTIONS.gemini[0]);
  const [language, setLanguage] = useState<Language>("vi");
  const [notice, setNotice] = useState("");
  const [section, setSection] = useState("ai");
  useEffect(() => {
    if (account.settings.data) {
      setProvider(account.settings.data.default_provider || "gemini");
      setModel(account.settings.data.default_model);
      setLanguage(account.settings.data.target_language);
    }
  }, [account.settings.data]);
  const refresh = async () => {
    if (isExtension())
      await chrome.storage.session.set({
        rh_account_revision: crypto.randomUUID(),
      });
    return Promise.all([
      client.invalidateQueries({ queryKey: ["keys"] }),
      client.invalidateQueries({ queryKey: ["settings"] }),
    ]);
  };
  const saveKey = useMutation({
    mutationFn: async () => {
      await api("/api-keys", {
        method: "POST",
        json: { provider, api_key: secret, set_active: true },
      });
      setSecret("");
      setNotice(
        "Đã lưu key. Chọn model và lưu tùy chọn bên dưới để dùng provider này.",
      );
    },
    onSuccess: refresh,
  });
  const removeKey = useMutation({
    mutationFn: (value: Provider) =>
      api(`/api-keys/${value}`, { method: "DELETE" }),
    onSuccess: refresh,
  });
  const validateKey = useMutation({
    mutationFn: (value: Provider) =>
      api(`/api-keys/${value}/validate`, { method: "POST" }),
    onSuccess: () => {
      setNotice("Key vẫn hoạt động và đã được xác thực lại.");
      return refresh();
    },
  });
  const saveReadingPreferences = (patch: Omit<SettingsPatch, "version">) => {
    settings.mutate(patch, {
      onSuccess: async () => {
        if (isExtension() && patch.proactive_assistance_enabled !== undefined) {
          await chrome.storage.session.set({
            rh_proactive_opt_in: patch.proactive_assistance_enabled,
            rh_account_revision: crypto.randomUUID(),
          });
        }
      },
    });
  };
  const settings = useMutation({
    mutationFn: async (patch: Omit<SettingsPatch, "version">) => {
      if (!account.settings.data) throw new Error("Chưa tải được tùy chọn.");
      const result = await api<Envelope<Settings>>("/users/me/settings", {
        method: "PATCH",
        json: { version: account.settings.data.version, ...patch },
      });
      return result.data;
    },
    onSuccess: () => {
      setNotice("Đã lưu tùy chọn đọc.");
      return refresh();
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: ["settings"] });
    },
  });
  const submitKey = (event: FormEvent) => {
    event.preventDefault();
    setNotice("");
    saveKey.mutate();
  };
  const busy =
    saveKey.isPending ||
    removeKey.isPending ||
    settings.isPending ||
    validateKey.isPending;
  return (
    <main className="options-main">
      <div className="options-heading">
        <p className="eyebrow">KHÔNG GIAN CỦA BẠN</p>
        <h1>
          Thiết lập một lần.
          <br />
          <span>Đọc theo cách của bạn.</span>
        </h1>
        <p className="muted">
          Chọn nhà cung cấp AI và điều chỉnh trải nghiệm đọc.
        </p>
        <p className="connected-server">
          Máy chủ đang kết nối: <span>{server}</span>
        </p>
      </div>
      <nav className="settings-nav" aria-label="Danh mục cài đặt">
        {[
          { id: "ai", label: "AI & ngôn ngữ", icon: KeyRound },
          { id: "reading", label: "Trải nghiệm đọc", icon: BookOpen },
          { id: "privacy", label: "Quyền riêng tư", icon: ShieldCheck },
          { id: "account", label: "Hồ sơ & dữ liệu", icon: UserRound },
          ...(account.user.data?.role === "admin"
            ? [{ id: "admin", label: "Quản trị", icon: Activity }]
            : []),
        ].map((item) => (
          <button
            key={item.id}
            aria-current={section === item.id ? "page" : undefined}
            onClick={() => {
              setSection(item.id);
              setNotice("");
            }}
          >
            <item.icon size={17} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
      <ErrorNotice
        error={
          account.user.error ||
          account.keys.error ||
          account.settings.error ||
          saveKey.error ||
          removeKey.error ||
          validateKey.error ||
          settings.error
        }
      />
      {notice && (
        <div className="notice notice-success" role="status">
          <Check size={16} />
          {notice}
        </div>
      )}
      <div hidden={section !== "ai"}>
        <section className="settings-card">
          <div className="section-title">
            <KeyRound size={20} />
            <div>
              <h2>API key của bạn</h2>
              <p className="muted text-sm">
                Key được mã hóa trong kho backend, không lưu trong trình duyệt.
              </p>
            </div>
          </div>
          <form onSubmit={submitKey} className="form-stack">
            <label htmlFor="provider">Nhà cung cấp</label>
            <select
              id="provider"
              value={provider}
              onChange={(event) => {
                const value = event.target.value as Provider;
                setProvider(value);
                setModel(MODEL_OPTIONS[value][0]);
                setSecret("");
              }}
            >
              <option value="gemini">Google Gemini</option>
              <option value="openai">OpenAI</option>
              <option value="claude">Anthropic Claude</option>
            </select>
            <label htmlFor="api-key">API key</label>
            <input
              id="api-key"
              type="password"
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
              placeholder="Dán API key để lưu hoặc thay thế"
              autoComplete="off"
              minLength={8}
              maxLength={4096}
              required
            />
            <Button type="submit" disabled={busy || !secret}>
              <ShieldCheck size={15} />
              {saveKey.isPending ? "Đang xác thực key…" : "Xác thực & lưu key"}
            </Button>
          </form>
          <div className="key-list">
            {account.keys.data?.length === 0 && (
              <p className="helper">
                Chưa có key nào. Thêm key để bắt đầu sử dụng AI.
              </p>
            )}
            {account.keys.data?.map((item) => (
              <div key={item.id} className="key-row">
                <span className="provider-letter">
                  {item.provider[0].toUpperCase()}
                </span>
                <div className="flex-1">
                  <strong>{item.provider}</strong>
                  <p className="muted text-xs">
                    {item.key_hint} ·{" "}
                    {item.is_active ? "Đang hoạt động" : "Chưa hoạt động"}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Xác thực lại key ${item.provider}`}
                  disabled={busy}
                  onClick={() => validateKey.mutate(item.provider)}
                >
                  <RefreshCw size={15} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  aria-label={`Xóa key ${item.provider}`}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Xóa key ${item.provider}? Các lần gửi tiếp theo có thể cần chọn lại provider.`,
                      )
                    )
                      removeKey.mutate(item.provider);
                  }}
                >
                  <Trash2 size={16} />
                </Button>
              </div>
            ))}
          </div>
        </section>
        <section className="settings-card">
          <h2>Tùy chọn đọc</h2>
          <form
            className="form-stack"
            onSubmit={(event) => {
              event.preventDefault();
              settings.mutate({
                default_provider: provider,
                default_model: model,
                target_language: language,
              });
            }}
          >
            <label htmlFor="model">Model của {provider}</label>
            <select
              id="model"
              value={model}
              onChange={(event) => setModel(event.target.value)}
            >
              {!MODEL_OPTIONS[provider].some((value) => value === model) && (
                <option value={model}>{model}</option>
              )}
              {MODEL_OPTIONS[provider].map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
            <p className="helper">
              Danh sách theo backend hiện tại. Quyền dùng model phụ thuộc tài
              khoản nhà cung cấp.
            </p>
            <label htmlFor="target-language">Ngôn ngữ dịch</label>
            <select
              id="target-language"
              value={language}
              onChange={(event) => setLanguage(event.target.value as Language)}
            >
              {Object.entries({
                vi: "Tiếng Việt",
                en: "English",
                ja: "日本語",
                zh: "中文",
                ko: "한국어",
                fr: "Français",
                de: "Deutsch",
                es: "Español",
              }).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <Button disabled={busy || !account.settings.data}>
              Lưu tùy chọn
            </Button>
          </form>
        </section>
      </div>
      <div hidden={section !== "privacy"}>
        <section className="settings-card">
          <div className="section-title">
            <ShieldCheck size={20} />
            <h2>Riêng tư</h2>
          </div>
          <label className="toggle-row">
            <span>
              <strong>Chế độ riêng tư</strong>
              <small>Không lưu nội dung chat vào lịch sử backend.</small>
            </span>
            <input
              type="checkbox"
              checked={account.settings.data?.privacy_mode_enabled || false}
              disabled={busy || !account.settings.data}
              onChange={(event) =>
                settings.mutate({ privacy_mode_enabled: event.target.checked })
              }
            />
          </label>
          <label className="toggle-row">
            <span>
              <strong>Kiểm tra dữ liệu nhạy cảm</strong>
              <small>Chặn gửi khi phát hiện thông tin cần bảo vệ.</small>
            </span>
            <input
              type="checkbox"
              checked={account.settings.data?.data_protection_mode ?? true}
              disabled={busy || !account.settings.data}
              onChange={(event) =>
                settings.mutate({ data_protection_mode: event.target.checked })
              }
            />
          </label>
          <p className="helper">
            Chế độ riêng tư vẫn có thống kê sử dụng tổng hợp. Không tự động gửi
            lại yêu cầu AI.
          </p>
        </section>
        {account.settings.data && (
          <PrivacyPreferences
            value={account.settings.data}
            busy={busy}
            onSave={(patch) => settings.mutate(patch)}
          />
        )}
      </div>
      {section === "reading" && account.settings.data && (
        <ReadingPreferences
          value={account.settings.data}
          busy={busy}
          onSave={saveReadingPreferences}
        />
      )}
      {section === "account" && account.user.data && (
        <>
          <SyncStatus />
          <AccountPanel user={account.user.data} />
        </>
      )}
      {section === "admin" && account.user.data?.role === "admin" && (
        <AdminPanel currentUserId={account.user.data.id} />
      )}
      <p className="settings-footer">
        <Settings2 size={13} />
        Thay đổi được lưu vào tài khoản và dùng chung trên các thiết bị.
      </p>
    </main>
  );
}
export default function OptionsApp() {
  return (
    <AppProvider>
      <Options />
    </AppProvider>
  );
}

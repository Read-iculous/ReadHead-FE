import { translate as t, useInterfaceLanguage } from "@/shared/i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Settings2, ShieldCheck } from "lucide-react";
import { AppProvider } from "@/shared/components/AppProvider";
import { Button } from "@/shared/components/ui/button";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { useAccount } from "@/shared/hooks/useAccount";
import { isExtension } from "@/shared/services/config";
import { useAuthStore } from "@/shared/stores/authStore";
import {
  getDisplayMode,
  setDisplayMode,
  type DisplayMode,
} from "@/shared/services/displayMode";
import { openOptions } from "@/shared/services/extension";
import { useState, useEffect } from "react";
import { api } from "@/shared/services/apiClient";
import { Toggle } from "@/shared/components/SettingsPanels";
function Popup() {
  useInterfaceLanguage();
  const account = useAccount();
  const origin = useAuthStore((state) => state.session?.apiOrigin);
  const client = useQueryClient();
  const preferences = useMutation({
    mutationFn: async (privateMode: boolean) => {
      if (!account.settings.data) return;
      await api("/users/me/settings", {
        method: "PATCH",
        json: {
          version: account.settings.data.version,
          privacy_mode_enabled: privateMode,
        },
      });
    },
    onSuccess: async () => {
      if (isExtension())
        await chrome.storage.session.set({
          rh_account_revision: crypto.randomUUID(),
        });
      return client.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: ["settings"] });
    },
  });
  const [error, setError] = useState<unknown>(null);
  const [displayMode, setMode] = useState<DisplayMode>("sidepanel");
  const [bubbleStatus, setBubbleStatus] = useState<string | null>(null);
  useEffect(() => {
    void getDisplayMode().then(setMode);
  }, []);
  const switchMode = async (mode: DisplayMode) => {
    setMode(mode);
    setBubbleStatus(null);
    await setDisplayMode(mode);
    // A popup click is a user gesture, so the side panel may be opened
    // immediately; the bubble appears on the page without any gesture need.
    if (mode === "sidepanel") {
      try {
        if (isExtension()) {
          const window = await chrome.windows.getCurrent();
          if (window.id !== undefined)
            await chrome.sidePanel.open({ windowId: window.id });
        } else location.href = "../sidepanel/index.html";
      } catch {
        setError(
          new Error(
            t("Không mở được Side Panel. Thử phím Ctrl+Shift+Y trên bài đọc."),
          ),
        );
      }
      return;
    }
    if (!isExtension()) return;
    // FE-36 self-diagnosis: the FAB only appears on a page whose content
    // script is alive (tabs opened before an extension reload keep the old
    // script), reading is enabled and the domain is not blacklisted.
    try {
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      const res = await chrome.tabs
        .sendMessage(tab.id as number, { type: "RH_BUBBLE_PING" })
        .catch(() => null);
      if (!res?.ok)
        setBubbleStatus(
          t(
            "Tab này chưa chạy ReadHead. Tải lại trang bài viết (F5), nút tròn sẽ xuất hiện.",
          ),
        );
      else if (res.value?.available)
        setBubbleStatus(
          t("Đã bật bong bóng chat trên tab này — nhìn góc phải dưới."),
        );
      else
        setBubbleStatus(
          t(
            "ReadHead đang tắt hoặc trang bị chặn trên tab này — bật lại trong popup hoặc kiểm tra danh sách chặn.",
          ),
        );
    } catch {
      setBubbleStatus(
        t(
          "Không đọc được tab này. Hãy mở một bài viết (http/https) rồi bật lại.",
        ),
      );
    }
  };
  const health = useQuery({
    queryKey: ["health", origin],
    queryFn: () =>
      api<{
        status: string;
      }>("/health", { public: true, apiOrigin: origin }),
  });
  async function openPanel() {
    try {
      if (isExtension()) {
        const window = await chrome.windows.getCurrent();
        if (window.id !== undefined)
          await chrome.sidePanel.open({ windowId: window.id });
      } else location.href = "../sidepanel/index.html";
    } catch {
      setError(
        new Error(
          t("Không mở được Side Panel. Thử phím Ctrl+Shift+Y trên bài đọc."),
        ),
      );
    }
  }
  return (
    <main className="popup-main">
      <p
        className="eyebrow truncate"
        title={account.user.data?.full_name || undefined}
      >
        {t("CHÀO")}{" "}
        {account.user.data?.full_name?.toLocaleUpperCase("vi") || t("BẠN")}
      </p>
      <h1>{t("Đọc theo cách của bạn.")}</h1>
      <div className="popup-status">
        <span
          className={health.isError ? "status-dot offline" : "status-dot"}
        />
        <span>
          {health.isPending
            ? t("Đang kiểm tra kết nối…")
            : health.isError
              ? t("Backend chưa sẵn sàng")
              : health.data?.status === "degraded"
                ? t("Kết nối hạn chế")
                : t("Đã kết nối backend")}
        </span>
      </div>
      <div className="popup-provider">
        <ShieldCheck size={18} />
        <span>
          {account.settings.data?.default_provider || t("Chưa chọn provider")}
          <small>
            {account.settings.data?.default_model ||
              t("Thêm API key trong cài đặt")}
          </small>
        </span>
      </div>
      <Toggle
        label={t("Đọc riêng tư")}
        description={t("Không lưu hội thoại vào lịch sử.")}
        checked={Boolean(account.settings.data?.privacy_mode_enabled)}
        disabled={!account.settings.data || preferences.isPending}
        onChange={(checked) => preferences.mutate(checked)}
      />
      <ErrorNotice
        error={
          error || health.error || account.settings.error || preferences.error
        }
      />
      <div className="mt-3">
        <p className="helper mb-1">{t("Kiểu hiển thị")}</p>
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant={displayMode === "sidepanel" ? "default" : "ghost"}
            className="w-full"
            onClick={() => void switchMode("sidepanel")}
          >
            {t("Side Panel")}
          </Button>
          <Button
            variant={displayMode === "bubble" ? "default" : "ghost"}
            className="w-full"
            onClick={() => void switchMode("bubble")}
          >
            {t("Bong bóng chat")}
          </Button>
        </div>
        {bubbleStatus && <p className="helper mt-2">{bubbleStatus}</p>}
      </div>
      <Button className="w-full" onClick={() => void openPanel()}>
        {t("Mở Side Panel")}
        <ArrowRight size={16} />
      </Button>
      <Button variant="ghost" className="w-full mt-2" onClick={openOptions}>
        <Settings2 size={15} />
        {t("Cài đặt & API key")}
      </Button>
      <p className="helper text-center mt-3">
        {t("Phím tắt")}
        <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Y</kbd>
      </p>
    </main>
  );
}
export default function PopupApp() {
  useInterfaceLanguage();
  return (
    <AppProvider surface="popup">
      <Popup />
    </AppProvider>
  );
}

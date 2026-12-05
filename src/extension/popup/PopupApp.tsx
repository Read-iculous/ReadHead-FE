import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Settings2, ShieldCheck } from "lucide-react";
import { AppProvider } from "@/shared/components/AppProvider";
import { Button } from "@/shared/components/ui/button";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { useAccount } from "@/shared/hooks/useAccount";
import { isExtension } from "@/shared/services/config";
import { useAuthStore } from "@/shared/stores/authStore";
import { openOptions } from "@/shared/services/extension";
import { useState } from "react";
import { api } from "@/shared/services/apiClient";
import { Toggle } from "@/shared/components/SettingsPanels";

function Popup() {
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
  const health = useQuery({
    queryKey: ["health", origin],
    queryFn: () =>
      api<{ status: string }>("/health", { public: true, apiOrigin: origin }),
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
          "Không mở được Side Panel. Thử phím Ctrl+Shift+Y trên bài đọc.",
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
        CHÀO {account.user.data?.full_name?.toLocaleUpperCase("vi") || "BẠN"}
      </p>
      <h1>Đọc theo cách của bạn.</h1>
      <div className="popup-status">
        <span
          className={health.isError ? "status-dot offline" : "status-dot"}
        />
        <span>
          {health.isPending
            ? "Đang kiểm tra kết nối…"
            : health.isError
              ? "Backend chưa sẵn sàng"
              : health.data?.status === "degraded"
                ? "Kết nối hạn chế"
                : "Đã kết nối backend"}
        </span>
      </div>
      <div className="popup-provider">
        <ShieldCheck size={18} />
        <span>
          {account.settings.data?.default_provider || "Chưa chọn provider"}
          <small>
            {account.settings.data?.default_model ||
              "Thêm API key trong cài đặt"}
          </small>
        </span>
      </div>
      <Toggle
        label="Đọc riêng tư"
        description="Không lưu hội thoại vào lịch sử."
        checked={Boolean(account.settings.data?.privacy_mode_enabled)}
        disabled={!account.settings.data || preferences.isPending}
        onChange={(checked) => preferences.mutate(checked)}
      />
      <ErrorNotice
        error={
          error || health.error || account.settings.error || preferences.error
        }
      />
      <Button className="w-full" onClick={() => void openPanel()}>
        Mở Side Panel
        <ArrowRight size={16} />
      </Button>
      <Button variant="ghost" className="w-full mt-2" onClick={openOptions}>
        <Settings2 size={15} />
        Cài đặt & API key
      </Button>
      <p className="helper text-center mt-3">
        Phím tắt <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Y</kbd>
      </p>
    </main>
  );
}
export default function PopupApp() {
  return (
    <AppProvider surface="popup">
      <Popup />
    </AppProvider>
  );
}

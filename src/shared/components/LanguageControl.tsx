import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useInterfaceLanguage, setInterfaceLanguage } from "@/shared/i18n";
import { api } from "@/shared/services/apiClient";
import { useAuthStore } from "@/shared/stores/authStore";
import type { Envelope, Settings } from "@/shared/types/api";
export function LanguageControl() {
  const language = useInterfaceLanguage();
  const session = useAuthStore((state) => state.session);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const client = useQueryClient();
  return (
    <div className="language-control">
      <select
        aria-label="Interface language / Ngôn ngữ giao diện"
        value={language}
        disabled={busy}
        onChange={async (event) => {
          const next = event.target.value;
          setBusy(true);
          setError("");
          try {
            if (session) {
              const current = (
                await api<Envelope<Settings>>("/users/me/settings")
              ).data;
              await api("/users/me/settings", {
                method: "PATCH",
                json: { version: current.version, ui_language: next },
              });
              await client.invalidateQueries({ queryKey: ["settings"] });
            }
            setInterfaceLanguage(next);
          } catch (failure) {
            setError(
              failure instanceof Error
                ? failure.message
                : "Language could not be saved",
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        <option value="vi">Tiếng Việt</option>
        <option value="en">English</option>
      </select>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}

/**
 * `/settings` (§4.3 — FE-20 foundation slice) — the full settings surface is
 * FE-38; FE-20 ships the hydration gate + the language pair (ui_language /
 * target_language → `PATCH /users/me/settings` with optimistic-concurrency
 * `version`), surfacing `400 UNSUPPORTED_LANGUAGE` gracefully and
 * `409 SETTINGS_VERSION_CONFLICT` with a reload guidance.
 */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { toast } from "@/shared/components/ui/use-toast";
import { api, ApiError } from "@/shared/services/apiClient";
import { getAccessToken } from "@/web/auth/tokenStore";
import { toApiErrorView } from "@/web/lib/errorMessages";
import type { Settings } from "@/shared/types/settings";
import type { TargetLanguage, UiLanguage } from "@/shared/types/api";

const UI_LANGUAGES: Array<{ value: UiLanguage; label: string }> = [
  { value: "vi", label: "Tiếng Việt" },
  { value: "en", label: "English" },
];

const TARGET_LANGUAGES: Array<{ value: TargetLanguage; label: string }> = [
  { value: "vi", label: "Tiếng Việt" },
  { value: "en", label: "English" },
  { value: "ja", label: "日本語" },
  { value: "ko", label: "한국어" },
  { value: "zh", label: "中文" },
];

async function fetchSettings(): Promise<Settings> {
  const token = getAccessToken();
  if (!token) throw new ApiError(401, { code: "UNAUTHORIZED", detail: "Session expired." });
  return api<Settings>("/users/me/settings", { bearer: token });
}

export function SettingsPage(): ReactNode {
  const query = useQuery({ queryKey: ["web", "settings"], queryFn: fetchSettings });
  const [uiLanguage, setUiLanguage] = useState<UiLanguage | null>(null);
  const [targetLanguage, setTargetLanguage] = useState<TargetLanguage | null>(null);
  const [saving, setSaving] = useState(false);

  const settings = query.data;
  const effectiveUi = uiLanguage ?? settings?.ui_language ?? "vi";
  const effectiveTarget = targetLanguage ?? settings?.target_language ?? "en";

  async function onSave(): Promise<void> {
    if (!settings) return;
    setSaving(true);
    try {
      await api<Settings>("/users/me/settings", {
        method: "PATCH",
        bearer: getAccessToken() ?? "",
        json: { version: settings.version, ui_language: effectiveUi, target_language: effectiveTarget },
      });
      setUiLanguage(null);
      setTargetLanguage(null);
      await query.refetch();
      toast({ variant: "success", title: "Đã lưu cài đặt ngôn ngữ." });
    } catch (error) {
      const view = toApiErrorView(error);
      if (view.code === "SETTINGS_VERSION_CONFLICT") {
        toast({ variant: "destructive", title: "Cài đặt đã đổi ở nơi khác — hãy tải lại trang." });
        await query.refetch();
      } else if (view.code === "UNSUPPORTED_LANGUAGE") {
        toast({ variant: "destructive", title: "Ngôn ngữ không được hỗ trợ — chọn lại." });
      } else {
        toast({ variant: "destructive", title: view.detail });
      }
    } finally {
      setSaving(false);
    }
  }

  const dirty = uiLanguage !== null || targetLanguage !== null;

  return (
    <main className="mx-auto max-w-2xl px-6 py-10">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Cài đặt</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Bản đầy đủ (BYOK, persona, trình bày, quyền riêng tư) sẽ có trong FE-38.
          </p>
        </div>
        <Link to="/dashboard" className="text-sm text-primary underline">
          ← Dashboard
        </Link>
      </header>

      {query.isError ? (
        <div className="mt-6">
          <ErrorBanner
            title="Không tải được cài đặt"
            description={toApiErrorView(query.error).detail}
            onDismiss={() => void query.refetch()}
          />
        </div>
      ) : null}

      <section className="mt-8 rounded-lg border border-border bg-card p-4" aria-label="Ngôn ngữ">
        <h2 className="text-sm font-semibold text-foreground">Ngôn ngữ</h2>
        {query.isPending ? (
          <Skeleton className="mt-3 h-24" />
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className="font-medium text-foreground">Ngôn ngữ giao diện</span>
              <select
                value={effectiveUi}
                onChange={(e) => setUiLanguage(e.target.value as UiLanguage)}
                className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                {UI_LANGUAGES.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="font-medium text-foreground">Ngôn ngữ dịch mục tiêu</span>
              <select
                value={effectiveTarget}
                onChange={(e) => setTargetLanguage(e.target.value as TargetLanguage)}
                className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                {TARGET_LANGUAGES.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        <div className="mt-4">
          <Button disabled={!settings || !dirty || saving} onClick={() => void onSave()}>
            {saving ? "Đang lưu…" : "Lưu thay đổi"}
          </Button>
        </div>
      </section>
    </main>
  );
}

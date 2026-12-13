/**
 * `/preferences` (§4.4, FE-38) — system-level settings:
 *  - Theme: dark/light via the FE-02 ThemeProvider tokens (instant CSS
 *    variable re-binding, persists in localStorage, applies to the whole
 *    portal immediately);
 *  - UI Language: `vi` (default) / `en` — the `ui_language` settings field,
 *    PATCHed with the standard version discipline and applied to the running
 *    i18next instance immediately (reactive runtime switch — NOT the
 *    translation language, which is separate).
 */
import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { toast } from "@/shared/components/ui/use-toast";
import { useTheme } from "@/shared/theme/ThemeProvider";
import type { RhTheme } from "@/shared/theme/tokens";
import { setInterfaceLanguage } from "@/shared/i18n";
import { ApiError } from "@/shared/services/apiClient";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import type { Settings, SettingsPatch } from "@/shared/types/settings";
import type { UiLanguage } from "@/shared/types/api";
import { fetchMySettings, patchMySettings } from "@/web/services/webPortalService";

const LANGUAGES: Array<{ value: UiLanguage; label: string }> = [
  { value: "vi", label: "Tiếng Việt" },
  { value: "en", label: "English" },
];

export function PreferencesPage(): ReactNode {
  const { theme, setTheme } = useTheme();
  const settingsQuery = useQuery({ queryKey: ["web", "settings"], queryFn: fetchMySettings });
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  // BE-37 (F16-C2): theme persists to the account (ui_theme) with the same
  // version discipline as every settings field, on top of the instant local
  // apply from setTheme (localStorage). No settings record yet (query still
  // loading or signed out) → device-local choice only.
  const themeMutation = useMutation({
    mutationFn: async (next: RhTheme) => {
      const current = queryClient.getQueryData<Settings>(["web", "settings"]);
      if (!current) return null;
      return patchMySettings({ ui_theme: next, version: current.version } as SettingsPatch);
    },
    onSuccess: async (settings) => {
      if (!settings) return;
      queryClient.setQueryData(["web", "settings"], settings);
      try {
        await getStorageAdapter().set(STORAGE_KEYS.settings, settings);
      } catch {
        /* cache best-effort */
      }
    },
    onError: (mutationError) => {
      if (mutationError instanceof ApiError && mutationError.status === 409) {
        void queryClient.invalidateQueries({ queryKey: ["web", "settings"] });
        setError("Cài đặt đã đổi trên thiết bị khác — tải lại rồi chọn lại giao diện.");
        return;
      }
      setError("Không đổi được giao diện.");
    },
  });

  // BE-37 (F16-C2): another device saved a theme → adopt it when this page
  // loads (machine B picks up machine A's choice on next /preferences visit).
  const beTheme = settingsQuery.data?.ui_theme;
  useEffect(() => {
    if ((beTheme === "light" || beTheme === "dark") && beTheme !== theme) {
      setTheme(beTheme);
    }
  }, [beTheme, theme, setTheme]);


  const languageMutation = useMutation({
    mutationFn: async (next: UiLanguage) => {
      const current = queryClient.getQueryData<Settings>(["web", "settings"]);
      if (!current) throw new ApiError(401, { code: "UNAUTHORIZED", detail: "Phiên hết hạn." });
      return patchMySettings({ ui_language: next, version: current.version } as SettingsPatch);
    },
    onSuccess: async (settings) => {
      queryClient.setQueryData(["web", "settings"], settings);
      setError(null);
      // Reactive runtime switch — every mounted translated surface re-renders.
      setInterfaceLanguage(settings.ui_language);
      // Mirror into the shared settings cache so a reload re-hydrates the
      // same language without waiting for the network (hydrateI18nLanguage).
      try {
        await getStorageAdapter().set(STORAGE_KEYS.settings, settings);
      } catch {
        /* cache best-effort */
      }
      toast({ title: "Đã đổi ngôn ngữ giao diện" });
    },
    onError: (mutationError) => {
      if (mutationError instanceof ApiError && mutationError.status === 409) {
        void queryClient.invalidateQueries({ queryKey: ["web", "settings"] });
        setError("Cài đặt đã đổi trên thiết bị khác — tải lại rồi chọn lại ngôn ngữ.");
        return;
      }
      setError("Không đổi được ngôn ngữ.");
    },
  });

  if (settingsQuery.isLoading) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 p-6">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6 p-6" data-rh-preferences>
      <header>
        <h1 className="text-2xl font-bold">Cài đặt hệ thống</h1>
        <p className="text-sm text-muted-foreground">Áp dụng tức thời cho toàn bộ web portal.</p>
      </header>

      <section className="rounded-md border p-4" aria-label="Theme">
        <h3 className="mb-1 text-base font-semibold">Giao diện</h3>
        <div className="flex gap-2">
          {(["light", "dark"] as RhTheme[]).map((option) => (
            <Button
              key={option}
              variant={theme === option ? "default" : "outline"}
              size="sm"
              onClick={() => {
              setTheme(option); // instant local apply (FE-02 tokens)
              themeMutation.mutate(option); // BE-37 account sync
            }}
            >
              {option === "light" ? "Sáng" : "Tối"}
            </Button>
          ))}
        </div>
      </section>

      <section className="rounded-md border p-4" aria-label="UI language" data-rh-ui-language>
        <h3 className="mb-1 text-base font-semibold">Ngôn ngữ giao diện</h3>
        <p className="mb-3 text-xs text-muted-foreground">
          Đổi ngay lập tức, không cần tải lại. Khác với ngôn ngữ dịch nội dung (cài đặt riêng).
        </p>
        <div className="flex flex-wrap gap-2">
          {LANGUAGES.map((lang) => (
            <Button
              key={lang.value}
              variant={settingsQuery.data?.ui_language === lang.value ? "default" : "outline"}
              size="sm"
              disabled={settingsQuery.isLoading || languageMutation.isPending}
              onClick={() => languageMutation.mutate(lang.value)}
            >
              {lang.label}
            </Button>
          ))}
        </div>
        {error ? (
          <p className="mt-3 text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
      </section>
    </div>
  );
}

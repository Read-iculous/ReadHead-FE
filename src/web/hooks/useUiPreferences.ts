/**
 * useUiPreferences — theme + UI-language controls for the shared navbar
 * (owner decision 18/12: the /preferences page had only these two controls,
 * so they moved into PortalNav and the page was removed). Theme applies
 * instantly (FE-02 tokens + localStorage) and persists to the account
 * (`ui_theme`) with the standard version discipline (BE-37, F16-C2); a theme
 * saved on another device is adopted when the settings query hydrates
 * (machine B). The UI language PATCHes `ui_language` and applies it to the
 * running i18next instance immediately (reactive runtime switch, BE-37).
 *
 * A navbar has no inline error slot, so failures surface as toasts (409
 * SETTINGS_VERSION_CONFLICT invalidates the settings cache first, mirroring
 * the old /preferences page behavior).
 */
import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "@/shared/components/ui/use-toast";
import { setInterfaceLanguage } from "@/shared/i18n";
import { ApiError } from "@/shared/services/apiClient";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { useTheme } from "@/shared/theme/ThemeProvider";
import type { RhTheme } from "@/shared/theme/tokens";
import type { Settings, SettingsPatch } from "@/shared/types/settings";
import type { UiLanguage } from "@/shared/types/api";
import { fetchMySettings, patchMySettings } from "@/web/services/webPortalService";

export function useUiPreferences(): {
  theme: RhTheme;
  setTheme: (next: RhTheme) => void;
  uiLanguage: UiLanguage;
  setUiLanguage: (next: UiLanguage) => void;
  /** A settings record is loaded — the language switch needs its version. */
  hasSettings: boolean;
  pending: boolean;
} {
  const { t } = useTranslation();
  const { theme, setTheme: applyLocalTheme } = useTheme();
  const queryClient = useQueryClient();
  const settingsQuery = useQuery({ queryKey: ["web", "settings"], queryFn: () => fetchMySettings() });

  const notifyError = (message: string): void => {
    toast({ title: message, variant: "destructive" });
  };

  // BE-37 (F16-C2): theme persists to the account (ui_theme) with the same
  // version discipline as every settings field, on top of the instant local
  // apply. No settings record yet → device-local choice only.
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
        notifyError(t("web.dashboard.navThemeConflict"));
        return;
      }
      notifyError(t("web.dashboard.navThemeError"));
    },
  });

  // BE-37 (F16-C2): another device saved a theme → adopt it when the settings
  // hydrate (machine B picks up machine A's choice on its next visit).
  const beTheme = settingsQuery.data?.ui_theme;
  useEffect(() => {
    if ((beTheme === "light" || beTheme === "dark") && beTheme !== theme) {
      applyLocalTheme(beTheme);
    }
  }, [beTheme, theme, applyLocalTheme]);

  const languageMutation = useMutation({
    mutationFn: async (next: UiLanguage) => {
      const current = queryClient.getQueryData<Settings>(["web", "settings"]);
      if (!current) throw new ApiError(401, { code: "UNAUTHORIZED", detail: t("web.dashboard.navSessionExpired") });
      return patchMySettings({ ui_language: next, version: current.version } as SettingsPatch);
    },
    onSuccess: async (settings) => {
      queryClient.setQueryData(["web", "settings"], settings);
      // Reactive runtime switch — every mounted translated surface re-renders.
      setInterfaceLanguage(settings.ui_language);
      // Mirror into the shared settings cache so a reload re-hydrates the
      // same language without waiting for the network (hydrateI18nLanguage).
      try {
        await getStorageAdapter().set(STORAGE_KEYS.settings, settings);
      } catch {
        /* cache best-effort */
      }
      toast({ title: t("web.dashboard.navLangChanged") });
    },
    onError: (mutationError) => {
      if (mutationError instanceof ApiError && mutationError.status === 409) {
        void queryClient.invalidateQueries({ queryKey: ["web", "settings"] });
        notifyError(t("web.dashboard.navLangConflict"));
        return;
      }
      notifyError(t("web.dashboard.navLangError"));
    },
  });

  const setTheme = (next: RhTheme): void => {
    applyLocalTheme(next); // instant local apply (FE-02 tokens)
    themeMutation.mutate(next); // BE-37 account sync
  };

  return {
    theme,
    setTheme,
    uiLanguage: settingsQuery.data?.ui_language ?? "vi",
    setUiLanguage: (next) => languageMutation.mutate(next),
    hasSettings: settingsQuery.data != null,
    pending: themeMutation.isPending || languageMutation.isPending,
  };
}

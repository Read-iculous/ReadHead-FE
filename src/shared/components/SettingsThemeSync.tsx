/**
 * F16-C2 (BE-37) — extension surfaces follow the account's `ui_theme`
 * setting: the settings store hydrates cache-first (chrome.storage → BE),
 * so the theme lands without waiting for the network, and ThemeProvider
 * mirrors the choice into the surface's localStorage for flash-free boots.
 *
 * The web portal never hydrates the settings store (it drives its own
 * react-query cache), so this component is a deliberate no-op there.
 */
import { useEffect, type ReactNode } from "react";
import { useTheme } from "@/shared/theme/ThemeProvider";
import { useSettingsStore } from "@/shared/stores/useSettingsStore";

export function SettingsThemeSync(): ReactNode {
  const uiTheme = useSettingsStore((state) => state.settings?.ui_theme);
  const { setTheme } = useTheme();

  useEffect(() => {
    if (uiTheme === "light" || uiTheme === "dark") setTheme(uiTheme);
  }, [uiTheme, setTheme]);

  return null;
}

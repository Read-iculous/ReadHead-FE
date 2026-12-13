/**
 * F16-C2 (BE-37) — extension surfaces follow the account `ui_theme` setting.
 * Portal parity: the same component is a no-op when the settings store has
 * no record (the web portal drives its own react-query cache).
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SettingsThemeSync } from "@/shared/components/SettingsThemeSync";
import { ThemeProvider } from "@/shared/theme/ThemeProvider";
import { useSettingsStore } from "@/shared/stores/useSettingsStore";
import type { Settings } from "@/shared/types/settings";

function settingsRecord(partial: Partial<Settings> = {}): Settings {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    default_provider: "gemini",
    default_model: "gemini-3.5-flash-lite",
    target_language: "vi",
    ui_language: "vi",
    explanation_level: "standard",
    accessibility_profile: {
      dyslexia_font: false,
      font_size_delta: 0,
      line_spacing: 1.5,
      bionic_reading: false,
      high_contrast: false,
    },
    proactive_assistance_enabled: true,
    proactive_sensitivity: "medium",
    data_protection_mode: true,
    privacy_mode_enabled: false,
    personalization_consent: false,
    persona: "general",
    dwell_tracking_enabled: true,
    auto_quiz_enabled: false,
    gaze_assist_enabled: false,
    blacklisted_domains: [],
    version: 1,
    updated_at: "2026-12-13T00:00:00Z",
    ...partial,
  } as Settings;
}

function renderSync(): void {
  render(
    <ThemeProvider>
      <SettingsThemeSync />
      <span>mounted</span>
    </ThemeProvider>,
  );
}

afterEach(() => {
  cleanup();
  useSettingsStore.setState({ settings: null });
  document.documentElement.removeAttribute("data-theme");
  window.localStorage.removeItem("rh.theme");
});

describe("SettingsThemeSync (F16-C2, BE-37)", () => {
  it("applies the account ui_theme to the surface (extension follows BE)", async () => {
    useSettingsStore.setState({ settings: settingsRecord({ ui_theme: "dark" }) });
    renderSync();
    expect(screen.getByText("mounted")).toBeTruthy();
    await waitFor(() =>
      expect(document.documentElement.getAttribute("data-theme")).toBe("dark"),
    );
    expect(window.localStorage.getItem("rh.theme")).toBe("dark");
  });

  it("is a no-op without a settings record (portal parity / signed out)", () => {
    useSettingsStore.setState({ settings: null });
    renderSync();
    // ThemeProvider's own local default stands; no account value overrides it.
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(window.localStorage.getItem("rh.theme")).toBeNull();
  });

  it("follows settings changes live (next sync pull flips the theme)", async () => {
    useSettingsStore.setState({ settings: settingsRecord({ ui_theme: "light" }) });
    renderSync();
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    useSettingsStore.setState({ settings: settingsRecord({ ui_theme: "dark" }) });
    await waitFor(() =>
      expect(document.documentElement.getAttribute("data-theme")).toBe("dark"),
    );
  });
});

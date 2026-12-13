/**
 * PreferencesPage tests (FE-38 §4.4): the theme buttons flip `data-theme` on
 * `<html>` instantly (FE-02 token re-binding) and the UI-language switch
 * PATCHes `ui_language` with the version discipline, then applies it to the
 * running i18next instance immediately (reactive runtime switch).
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({
  fetchMySettings: vi.fn(),
  patchMySettings: vi.fn(),
}));

vi.mock("@/web/services/webPortalService", () => service);

const i18n = vi.hoisted(() => ({
  setInterfaceLanguage: vi.fn((value: string) => value),
}));

// F17-C1: the page now translates through the real i18next instance, so keep
// the actual module (resources + sync init) and only spy on the language
// application entry point.
vi.mock("@/shared/i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/i18n")>();
  return { ...actual, setInterfaceLanguage: i18n.setInterfaceLanguage };
});

const toastSpy = vi.hoisted(() => vi.fn());
vi.mock("@/shared/components/ui/use-toast", () => ({ toast: toastSpy }));

import { ThemeProvider } from "@/shared/theme/ThemeProvider";
import { PreferencesPage } from "@/web/pages/settings/PreferencesPage";
import type { Settings } from "@/shared/types/settings";

afterEach(cleanup);

function settingsRecord(partial: Partial<Settings> = {}): Settings {
  return {
    id: "s-1",
    default_provider: null,
    default_model: "",
    target_language: "vi",
    ui_language: "vi",
    explanation_level: "standard",
    accessibility_profile: {
      dyslexia_font: false,
      font_size_delta: 0,
      line_spacing: 1,
      bionic_reading: false,
      high_contrast: false,
    },
    proactive_assistance_enabled: true,
    proactive_sensitivity: "medium",
    data_protection_mode: false,
    privacy_mode_enabled: false,
    personalization_consent: false,
    persona: "general",
    dwell_tracking_enabled: true,
    auto_quiz_enabled: false,
    gaze_assist_enabled: false,
    blacklisted_domains: [],
    version: 3,
    updated_at: "2026-12-01T00:00:00Z",
    ...partial,
  };
}

function renderPage(): void {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <MemoryRouter>
          <PreferencesPage />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  toastSpy.mockReset();
  i18n.setInterfaceLanguage.mockClear();
  service.fetchMySettings.mockReset().mockResolvedValue(settingsRecord());
  service.patchMySettings.mockReset();
  document.documentElement.removeAttribute("data-theme");
  try {
    window.localStorage.removeItem("rh.theme");
  } catch {
    /* jsdom fine */
  }
});

describe("PreferencesPage (FE-38 §4.4)", () => {
  it("applies the dark theme instantly and persists it locally", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Tối" }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(window.localStorage.getItem("rh.theme")).toBe("dark");
  });

  it("PATCHes ui_theme with the version when switching theme (BE-37, F16-C2)", async () => {
    service.patchMySettings.mockResolvedValue(settingsRecord({ ui_theme: "dark", version: 4 }));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Tối" }));
    await waitFor(() =>
      expect(service.patchMySettings).toHaveBeenCalledWith(
        expect.objectContaining({ ui_theme: "dark", version: 3 }),
      ),
    );
  });

  it("adopts ui_theme saved on another device when the page loads (machine B)", async () => {
    service.fetchMySettings.mockResolvedValue(settingsRecord({ ui_theme: "dark" }));
    renderPage();
    await waitFor(() =>
      expect(document.documentElement.getAttribute("data-theme")).toBe("dark"),
    );
    expect(window.localStorage.getItem("rh.theme")).toBe("dark");
  });

  it("PATCHes ui_language with the version and applies it to i18next immediately", async () => {
    service.patchMySettings.mockResolvedValue(settingsRecord({ ui_language: "en", version: 4 }));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "English" }));
    await waitFor(() =>
      expect(service.patchMySettings).toHaveBeenCalledWith(
        expect.objectContaining({ ui_language: "en", version: 3 }),
      ),
    );
    await waitFor(() => expect(i18n.setInterfaceLanguage).toHaveBeenCalledWith("en"));
  });
});

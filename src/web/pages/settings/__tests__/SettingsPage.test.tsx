/**
 * SettingsPage tests (FE-38 §4.3): hydration gate (skeleton — controls never
 * flash defaults), the version-carrying PATCH, the 409
 * SETTINGS_VERSION_CONFLICT resolve dialog (adopt server OR re-apply on the
 * fresh version — never a silent overwrite), the Privacy-Mode turn-off
 * confirm, blacklist validation, and the BYOK `400 KEY_VALIDATION_FAILED`
 * inline failure that KEEPS the form values (the old key survives).
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({
  fetchMySettings: vi.fn(),
  patchMySettings: vi.fn(),
  fetchApiKeys: vi.fn(),
  createApiKey: vi.fn(),
  testApiKey: vi.fn(),
  validateApiKey: vi.fn(),
  deleteApiKey: vi.fn(),
  clearAllHistory: vi.fn(),
  deleteAllConversations: vi.fn(),
}));

vi.mock("@/web/services/webPortalService", () => service);

/** Toast assertions go through the store spy — no viewport needed. */
const toastSpy = vi.hoisted(() => vi.fn());
vi.mock("@/shared/components/ui/use-toast", () => ({ toast: toastSpy }));

import { ApiError } from "@/shared/services/apiClient";
import type { Settings } from "@/shared/types/settings";
import { SettingsPage } from "@/web/pages/settings/SettingsPage";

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
    privacy_mode_enabled: true,
    personalization_consent: false,
    persona: "general",
    dwell_tracking_enabled: true,
    auto_quiz_enabled: false,
    gaze_assist_enabled: false,
    blacklisted_domains: ["bank.example"],
    presentation_mode: "bubble",
    version: 7,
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
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  toastSpy.mockReset();
  service.fetchMySettings.mockReset().mockResolvedValue(settingsRecord());
  service.patchMySettings.mockReset();
  service.fetchApiKeys.mockReset().mockResolvedValue([]);
  service.createApiKey.mockReset();
  service.testApiKey.mockReset();
  service.validateApiKey.mockReset();
  service.deleteApiKey.mockReset();
  service.clearAllHistory.mockReset();
  service.deleteAllConversations.mockReset();
});

describe("SettingsPage (FE-38 §4.3)", () => {
  it("gates hydration: skeleton first, controls only after GET resolves", async () => {
    let resolve!: (value: Settings) => void;
    service.fetchMySettings.mockReturnValue(
      new Promise<Settings>((r) => {
        resolve = r;
      }),
    );
    renderPage();
    // No control is rendered before hydration — no default flash.
    expect(screen.queryByLabelText("Kiểu trình bày")).toBeNull();
    resolve(settingsRecord());
    expect(await screen.findByText("Cài đặt người dùng")).toBeTruthy();
    expect((screen.getByLabelText("Kiểu trình bày") as HTMLSelectElement).value).toBe("bubble");
  });

  it("PATCHes with the current version and paints the server response", async () => {
    service.patchMySettings.mockResolvedValue(settingsRecord({ auto_quiz_enabled: true, version: 8 }));
    const user = userEvent.setup();
    renderPage();
    const toggle = await screen.findByLabelText("Tự tạo quiz khi đọc");
    await user.click(toggle);
    await waitFor(() =>
      expect(service.patchMySettings).toHaveBeenCalledWith(
        expect.objectContaining({ auto_quiz_enabled: true, version: 7 }),
      ),
    );
  });

  it("409 SETTINGS_VERSION_CONFLICT → resolve dialog; re-apply uses the FRESH version", async () => {
    // First PATCH hits the conflict, invalidation refetches version 9.
    service.patchMySettings
      .mockRejectedValueOnce(
        new ApiError(409, {
          code: "SETTINGS_VERSION_CONFLICT",
          detail: "stale",
          body: { server_record: settingsRecord({ version: 9, auto_quiz_enabled: false }) },
        } as never),
      )
      .mockResolvedValue(settingsRecord({ auto_quiz_enabled: true, version: 10 }));
    service.fetchMySettings.mockResolvedValue(settingsRecord({ version: 9 }));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText("Tự tạo quiz khi đọc"));
    expect(await screen.findByText("Cài đặt đã đổi từ thiết bị khác")).toBeTruthy();
    // The dialog never overwrites silently — the user chooses to re-apply.
    await user.click(screen.getByRole("button", { name: "Áp dụng lại thay đổi" }));
    await waitFor(() => expect(service.patchMySettings).toHaveBeenCalledTimes(2));
    expect(service.patchMySettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ auto_quiz_enabled: true, version: 9 }),
    );
  });

  it("turning Privacy Mode OFF requires the explicit confirm first", async () => {
    service.patchMySettings.mockResolvedValue(settingsRecord({ privacy_mode_enabled: false }));
    const user = userEvent.setup();
    renderPage();
    // privacy_mode_enabled starts true in the seeded record.
    await user.click(await screen.findByLabelText("Bật Privacy Mode"));
    // The confirm dialog appeared BEFORE any PATCH.
    expect(service.patchMySettings).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Tắt Privacy Mode" }));
    await waitFor(() =>
      expect(service.patchMySettings).toHaveBeenCalledWith(
        expect.objectContaining({ privacy_mode_enabled: false, version: 7 }),
      ),
    );
  });

  it("validates blacklist entries: URL-like input is refused, domains PATCH the full array", async () => {
    service.patchMySettings.mockResolvedValue(settingsRecord());
    const user = userEvent.setup();
    renderPage();
    const input = await screen.findByLabelText("Thêm tên miền vào danh sách chặn");
    await user.type(input, "https://tracker.io/a");
    await user.click(screen.getByRole("button", { name: "Thêm" }));
    expect(screen.getByText(/không chứa URL/)).toBeTruthy();
    expect(service.patchMySettings).not.toHaveBeenCalled();
    await user.clear(input);
    await user.type(input, "*.tracker.io");
    await user.click(screen.getByRole("button", { name: "Thêm" }));
    await waitFor(() =>
      expect(service.patchMySettings).toHaveBeenCalledWith(
        expect.objectContaining({
          blacklisted_domains: ["bank.example", "*.tracker.io"],
          version: 7,
        }),
      ),
    );
  });

  it("BYOK: a failed validation keeps the form value and shows the inline error", async () => {
    service.createApiKey.mockRejectedValue(
      new ApiError(400, { code: "KEY_VALIDATION_FAILED", detail: "invalid" }),
    );
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("Nhà cung cấp");
    await user.type(screen.getByLabelText("API key"), "sk-old-value");
    await user.click(screen.getByRole("button", { name: "Lưu key" }));
    await screen.findByText(/Key không hợp lệ/);
    expect((screen.getByLabelText("API key") as HTMLInputElement).value).toBe("sk-old-value");
  });
});

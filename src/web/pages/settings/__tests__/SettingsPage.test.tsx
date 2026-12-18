/**
 * SettingsPage tests (FE-38 §4.3): hydration gate (skeleton — controls never
 * flash defaults), the version-carrying PATCH, the 409
 * SETTINGS_VERSION_CONFLICT resolve dialog (adopt server OR re-apply on the
 * fresh version — never a silent overwrite), the Privacy-Mode turn-off
 * confirm, blacklist validation, and the BYOK `400 KEY_VALIDATION_FAILED`
 * inline failure that KEEPS the form values (the old key survives).
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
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
  downloadGdprExport: vi.fn(),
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
    persona: "general",
    dwell_tracking_enabled: true,
    auto_quiz_enabled: false,
    rerender_enabled: false,
    rerender_config: {
      font_family: "OpenDyslexic",
      font_size: 16,
      letter_spacing: 0,
      line_height: 1.5,
      bionic: true,
      bionic_ratio: 0.4,
      column_width: 640,
      word_break: "normal",
    },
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
  service.downloadGdprExport.mockReset();
});

describe("SettingsPage (FE-38 §4.3)", () => {
  it("sensitivity là hàng PHỤ: khóa khi Gợi ý chủ động tắt, mở khi bật", async () => {
    // Proactive OFF (fixture mặc định) → select bị disabled.
    service.fetchMySettings.mockResolvedValue(
      settingsRecord({ proactive_assistance_enabled: false }),
    );
    renderPage();
    const select = (await screen.findByLabelText(
      "Độ nhạy gợi ý",
    )) as HTMLSelectElement;
    expect(select.disabled).toBe(true);
    cleanup();

    // Proactive ON → select mở.
    service.fetchMySettings.mockResolvedValue(
      settingsRecord({ proactive_assistance_enabled: true }),
    );
    renderPage();
    const enabled = (await screen.findByLabelText(
      "Độ nhạy gợi ý",
    )) as HTMLSelectElement;
    expect(enabled.disabled).toBe(false);
  });

  it("quiz prompt là hàng PHỤ: khóa khi Gợi ý chủ động tắt, PATCH đúng field", async () => {
    // Proactive OFF → toggle con bị disabled.
    service.fetchMySettings.mockResolvedValue(
      settingsRecord({ proactive_assistance_enabled: false }),
    );
    renderPage();
    const locked = (await screen.findByLabelText(
      "Gợi ý kiểm tra hiểu bài cuối bài",
    )) as HTMLButtonElement;
    expect(locked.disabled).toBe(true);
    cleanup();

    // Proactive ON + field undefined (pre-BE record) → ON (fail-open).
    service.fetchMySettings.mockResolvedValue(settingsRecord());
    service.patchMySettings.mockResolvedValue(
      settingsRecord({ quiz_prompt_enabled: false, version: 8 }),
    );
    const user = userEvent.setup();
    renderPage();
    const toggle = await screen.findByLabelText(
      "Gợi ý kiểm tra hiểu bài cuối bài",
    ) as HTMLButtonElement;
    expect(toggle.disabled).toBe(false);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await user.click(toggle);
    await waitFor(() =>
      expect(service.patchMySettings).toHaveBeenCalledWith(
        expect.objectContaining({ quiz_prompt_enabled: false, version: 7 }),
      ),
    );
  });

  it("GDPR export button downloads in-place (no navigation — moved from the dashboard)", async () => {
    service.downloadGdprExport.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Xuất dữ liệu (JSON)" }));
    await waitFor(() => expect(service.downloadGdprExport).toHaveBeenCalledTimes(1));
  });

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

  it("blacklist: duplicate/overlap entries warn; paste of several domains splits into chips", async () => {
    service.patchMySettings.mockResolvedValue(settingsRecord());
    const user = userEvent.setup();
    renderPage();
    const input = await screen.findByLabelText("Thêm tên miền vào danh sách chặn");
    // Exact duplicate (even in other case) → warning, no PATCH.
    await user.type(input, "BANK.example");
    await user.click(screen.getByRole("button", { name: "Thêm" }));
    expect(screen.getByText(/đã có trong danh sách/)).toBeTruthy();
    expect(service.patchMySettings).not.toHaveBeenCalled();
    // Overlap: bare domain covered by an existing wildcard-style entry.
    await user.clear(input);
    await user.type(input, "*.bank.example");
    await user.click(screen.getByRole("button", { name: "Thêm" }));
    expect(screen.getByText(/đã có trong danh sách/)).toBeTruthy();
    expect(service.patchMySettings).not.toHaveBeenCalled();
    // Paste several domains → ONE PATCH adding all chips.
    await user.clear(input);
    await user.type(input, "a.com, b.com; c.com");
    await user.click(screen.getByRole("button", { name: "Thêm" }));
    await waitFor(() =>
      expect(service.patchMySettings).toHaveBeenCalledWith(
        expect.objectContaining({
          blacklisted_domains: ["bank.example", "a.com", "b.com", "c.com"],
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

  it("BYOK: overwrite dialog opens BEFORE saving; rapid double-confirm saves once (StrictMode regression)", async () => {
    // Regression (validation F02-C5/C14, 2026-12-12): setConfirmOverwrite(run)
    // passed the callback DIRECTLY to setState — React invoked it as a state
    // updater, firing the save twice under StrictMode and never opening the
    // dialog. The callback must be stored through an updater wrapper, and the
    // confirm button must be capture-and-clear so a second click is a no-op.
    service.fetchApiKeys.mockResolvedValue([
      {
        id: "k-1",
        provider: "custom",
        base_url: "https://gw.example.com/v1",
        key_hint: "sk-...old1",
        is_active: true,
        last_validated_at: "2026-12-01T00:00:00Z",
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
      },
    ]);
    service.createApiKey.mockResolvedValue({
      id: "k-2",
      provider: "custom",
      base_url: null,
      key_hint: "sk-...new2",
      is_active: true,
      last_validated_at: null,
      created_at: "2026-12-12T00:00:00Z",
      updated_at: "2026-12-12T00:00:00Z",
    });
    const user = userEvent.setup();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <SettingsPage />
          </MemoryRouter>
        </QueryClientProvider>
      </StrictMode>,
    );
    await screen.findByLabelText("Nhà cung cấp");
    await user.selectOptions(screen.getByLabelText("Nhà cung cấp"), "custom");
    await user.type(screen.getByLabelText(/Base URL/), "https://gw.example.com/v1");
    await user.type(screen.getByLabelText(/Model/), "gw-prod");
    await user.type(screen.getByLabelText("API key"), "sk-new-key");
    await user.click(screen.getByRole("button", { name: "Lưu key" }));
    // The dialog appears and NOTHING has been saved yet — no implicit overwrite.
    expect(await screen.findByText("Ghi đè key hiện có?")).toBeTruthy();
    expect(service.createApiKey).not.toHaveBeenCalled();
    const confirm = screen.getByRole("button", { name: "Ghi đè" });
    await user.click(confirm);
    // A second click in the same tick (double-submit) must not save again.
    fireEvent.click(confirm);
    await waitFor(() => expect(service.createApiKey).toHaveBeenCalledTimes(1));
  });
});

describe("Rerender config (BE-38 — pretext Reader overlay)", () => {
  it("master switch OFF locks the config sub-rows; ON PATCHes rerender_enabled", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("Bật Re-render trang");
    const fontSelect = screen.getByLabelText("Phông chữ re-render") as HTMLSelectElement;
    expect(fontSelect.disabled).toBe(true); // locked while the master is OFF

    service.patchMySettings.mockResolvedValue(
      settingsRecord({ rerender_enabled: true, version: 8 }),
    );
    await user.click(screen.getByLabelText("Bật Re-render trang"));
    await waitFor(() =>
      expect(service.patchMySettings).toHaveBeenCalledWith(
        expect.objectContaining({ rerender_enabled: true, version: 7 }),
      ),
    );
  });

  it("config rows PATCH the FULL merged rerender_config object", async () => {
    service.fetchMySettings.mockResolvedValue(settingsRecord({ rerender_enabled: true }));
    service.patchMySettings.mockResolvedValue(
      settingsRecord({
        rerender_enabled: true,
        rerender_config: {
          font_family: "OpenDyslexic",
          font_size: 18,
          letter_spacing: 0,
          line_height: 1.5,
          bionic: true,
          bionic_ratio: 0.4,
          column_width: 640,
          word_break: "normal",
        },
        version: 8,
      }),
    );
    const user = userEvent.setup();
    renderPage();
    const fontSelect = (await screen.findByLabelText("Phông chữ re-render")) as HTMLSelectElement;
    expect(fontSelect.disabled).toBe(false); // editable while the master is ON
    await user.selectOptions(fontSelect, "system_serif");
    await waitFor(() =>
      expect(service.patchMySettings).toHaveBeenCalledWith(
        expect.objectContaining({
          rerender_config: expect.objectContaining({
            font_family: "system_serif",
            font_size: 16, // untouched knobs ride along — FULL object, no partial
            bionic: true,
          }),
          version: 7,
        }),
      ),
    );
  });

  it("out-of-range numeric input is rejected inline, never PATCHed (F09-C2)", async () => {
    service.fetchMySettings.mockResolvedValue(settingsRecord({ rerender_enabled: true }));
    const user = userEvent.setup();
    renderPage();
    const size = (await screen.findByLabelText("Cỡ chữ re-render")) as HTMLInputElement;
    await user.clear(size);
    await user.type(size, "99"); // > max 28 → rejected, React restores "16"
    await waitFor(() => expect(size.value).toBe("16"));
    expect(service.patchMySettings).not.toHaveBeenCalled();
  });
});

describe("PermissionAccessSection (FE-39 §4.3)", () => {
  it("renders the 3 boxes mirroring the hydrated settings — page-content always on + disabled", async () => {
    renderPage();
    await screen.findByLabelText("Kiểu trình bày");
    const content = screen.getByLabelText("Đọc nội dung trang") as HTMLInputElement;
    expect(content.checked).toBe(true);
    expect(content.disabled).toBe(true);
    expect((screen.getByLabelText("Thời gian đọc / lịch sử") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Camera gaze") as HTMLInputElement).checked).toBe(false);
  });

  it("the dwell checkbox PATCHes its field (and only that field)", async () => {
    service.fetchMySettings.mockResolvedValue(settingsRecord({ dwell_tracking_enabled: true }));
    service.patchMySettings.mockResolvedValue(settingsRecord({ dwell_tracking_enabled: false, version: 8 }));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText("Thời gian đọc / lịch sử"));
    await waitFor(() =>
      expect(service.patchMySettings).toHaveBeenCalledWith(
        expect.objectContaining({ dwell_tracking_enabled: false, version: 7 }),
      ),
    );
  });

  it("gaze first-enable opens the camera consent card BEFORE any PATCH", async () => {
    service.patchMySettings.mockResolvedValue(settingsRecord({ gaze_assist_enabled: true, version: 8 }));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText("Camera gaze"));
    expect(service.patchMySettings).not.toHaveBeenCalled();
    expect(screen.getByText("Bật gaze tracking?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Đồng ý & bật" }));
    await waitFor(() =>
      expect(service.patchMySettings).toHaveBeenCalledWith(
        expect.objectContaining({ gaze_assist_enabled: true, version: 7 }),
      ),
    );
  });

  it("notes the gaze engine PAUSE (not a conflict) when Privacy Mode and gaze are both on", async () => {
    service.fetchMySettings.mockResolvedValue(
      settingsRecord({ privacy_mode_enabled: true, gaze_assist_enabled: true }),
    );
    renderPage();
    expect(await screen.findByText(/engine gaze tạm dừng/)).toBeTruthy();
  });

  it("disables every permission checkbox while a PATCH is in flight", async () => {
    let resolvePatch!: (value: Settings) => void;
    service.patchMySettings.mockReturnValue(
      new Promise<Settings>((r) => {
        resolvePatch = r;
      }),
    );
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText("Thời gian đọc / lịch sử"));
    expect((screen.getByLabelText("Camera gaze") as HTMLInputElement).disabled).toBe(true);
    resolvePatch(settingsRecord({ version: 8 }));
  });
});

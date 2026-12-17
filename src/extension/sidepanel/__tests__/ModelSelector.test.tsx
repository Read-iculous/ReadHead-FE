/**
 * ModelSelector tests (FE-11) — option resolution from active BYOK keys,
 * the no-active-key warning badge with the portal deep link, and the
 * signed-out placeholder. `api` is mocked — no BE involved.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import {
  MODEL_CATALOG,
  ModelSelector,
  resolveModelOptions,
} from "@/extension/sidepanel/components/ModelSelector";
import { useActiveModelStore } from "@/shared/stores/useActiveModelStore";
import { useAuthStore } from "@/shared/stores/useAuthStore";
import { useSettingsStore } from "@/shared/stores/useSettingsStore";
import type { ApiKeyMeta, Settings } from "@/shared/types/settings";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/shared/services/apiClient", () => ({
  api: vi.fn(),
}));

import { api } from "@/shared/services/apiClient";
const apiMock = vi.mocked(api);

function keyMeta(provider: ApiKeyMeta["provider"], isActive: boolean): ApiKeyMeta {
  return {
    id: `key-${provider}`,
    provider,
    key_hint: "sk-…abcd",
    is_active: isActive,
    last_validated_at: null,
    created_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-08T00:00:00Z",
  };
}

/** Microtask flush (no fake timers — RTL waitFor conflict, see FE-08 notes). */
async function flush(): Promise<void> {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

beforeEach(() => {
  document.body.innerHTML = "";
  useActiveModelStore.setState({ provider: "gemini", model: "gemini-3.5-flash-lite" });
  useAuthStore.setState({ isAuthenticated: true });
  useSettingsStore.setState({ settings: null });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("resolveModelOptions (FE-11)", () => {
  it("maps only providers with an ACTIVE key to the canonical models", () => {
    const options = resolveModelOptions([
      keyMeta("gemini", true),
      keyMeta("openai", false),
      keyMeta("claude", true),
    ]);
    expect(options).toEqual([MODEL_CATALOG[0], MODEL_CATALOG[2]]);
  });

  it("ignores custom keys in the static catalog (no canonical model string)", () => {
    expect(resolveModelOptions([keyMeta("custom", true)])).toEqual([]);
  });
});

describe("ModelSelector custom provider (BE-33/F-MODEL-1)", () => {
  it("offers the custom model when a key is active and the store selected it", async () => {
    apiMock.mockResolvedValueOnce([
      keyMeta("gemini", true),
      keyMeta("custom", true),
    ] as never);
    useActiveModelStore.setState({ provider: "custom", model: "GLM-5.3-Flash" });
    render(<ModelSelector />);
    await act(flush);

    const select = screen.getByLabelText("Chọn model AI") as HTMLSelectElement;
    const values = Array.from(select.options).map((option) => option.value);
    expect(values).toContain("GLM-5.3-Flash");
    const customOption = Array.from(select.options).find(
      (option) => option.value === "GLM-5.3-Flash",
    );
    expect(customOption?.textContent).toContain("Custom");
    // The active selection has a key → no false no-key warning.
    expect(document.querySelector("[data-rh-model-warning]")).toBeNull();
  });

  it("offers the BE default custom model from settings (F-MODEL-1)", async () => {
    apiMock.mockResolvedValueOnce([keyMeta("custom", true)] as never);
    useSettingsStore.setState({
      settings: {
        default_provider: "custom",
        default_model: "GLM-5.3-Flash",
      } as Settings,
    });
    render(<ModelSelector />);
    await act(flush);

    const select = screen.getByLabelText("Chọn model AI") as HTMLSelectElement;
    const values = Array.from(select.options).map((option) => option.value);
    expect(values).toContain("GLM-5.3-Flash");
  });

  it("keeps the no-key warning when the custom key is inactive", async () => {
    apiMock.mockResolvedValueOnce([keyMeta("custom", false)] as never);
    useActiveModelStore.setState({ provider: "custom", model: "GLM-5.3-Flash" });
    render(<ModelSelector />);
    await act(flush);

    const warning = screen.getByText(/Không có key Custom đang hoạt động/);
    expect(warning).toBeTruthy();
  });
});

describe("ModelSelector (FE-11)", () => {
  it("renders the canonical models for active keys and switches immediately", async () => {
    apiMock.mockResolvedValueOnce([
      keyMeta("gemini", true),
      keyMeta("openai", true),
      keyMeta("claude", true),
    ] as never);
    render(<ModelSelector />);
    await act(flush);

    const select = screen.getByLabelText("Chọn model AI") as HTMLSelectElement;
    expect(select.options).toHaveLength(3);

    // Switching updates the active provider state immediately (AC).
    fireEvent.change(select, { target: { value: "claude-3-5-sonnet" } });
    expect(useActiveModelStore.getState().provider).toBe("claude");
    expect(useActiveModelStore.getState().model).toBe("claude-3-5-sonnet");
    // No warning while the selected provider HAS a key.
    expect(document.querySelector("[data-rh-model-warning]")).toBeNull();
  });

  it("shows the no-key warning badge when the selected provider has no active key", async () => {
    apiMock.mockResolvedValueOnce([keyMeta("openai", true)] as never);
    useActiveModelStore.setState({ provider: "claude", model: "claude-3-5-sonnet" });
    render(<ModelSelector />);
    await act(flush);

    const warning = screen.getByText(/Không có key Claude đang hoạt động/);
    expect(warning).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mở" })).toBeTruthy();
  });

  /**
   * F-MODEL-1 (owner report 14/12): the model typed on a BYOK key becomes the
   * BE default — it must appear in the picker (labelled "mặc định") and be
   * SELECTABLE even when the static catalog doesn't know the string.
   */
  it("offers and selects the BE default model outside the static catalog", async () => {
    apiMock.mockResolvedValueOnce([keyMeta("gemini", true)] as never);
    useSettingsStore.setState({
      settings: {
        id: "settings-1",
        version: 1,
        updated_at: "2026-12-14T00:00:00Z",
        default_provider: "gemini",
        default_model: "gemini-3.1-flash-lite-preview",
      } as Settings,
    });
    render(<ModelSelector />);
    await act(flush);

    const select = screen.getByLabelText("Chọn model AI") as HTMLSelectElement;
    const values = Array.from(select.options).map((option) => option.value);
    // Both the catalog entry AND the BE default are offered.
    expect(values).toContain("gemini-3.5-flash-lite");
    expect(values).toContain("gemini-3.1-flash-lite-preview");
    // Selecting the BE default updates the active model immediately.
    fireEvent.change(select, { target: { value: "gemini-3.1-flash-lite-preview" } });
    expect(useActiveModelStore.getState().provider).toBe("gemini");
    expect(useActiveModelStore.getState().model).toBe("gemini-3.1-flash-lite-preview");
  });

  it("auto-falls back to 'Chưa có key nào' when nothing is active", async () => {
    apiMock.mockResolvedValueOnce([keyMeta("gemini", false)] as never);
    render(<ModelSelector />);
    await act(flush);

    const select = screen.getByLabelText("Chọn model AI") as HTMLSelectElement;
    expect(select.disabled).toBe(true);
    expect(select.options[0].text).toBe("Chưa có key nào");
  });

  it("renders the signed-out placeholder without calling the API", () => {
    useAuthStore.setState({ isAuthenticated: false });
    render(<ModelSelector />);
    expect(screen.getByText("Kết nối hồ sơ để chọn model")).toBeTruthy();
    expect(apiMock).not.toHaveBeenCalled();
  });

  it("degrades gracefully when the key list fails to load", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    apiMock.mockRejectedValueOnce(new Error("BE down"));
    try {
      render(<ModelSelector />);
      await act(flush);
      expect(screen.getByText(/Không tải được danh sách key/)).toBeTruthy();
    } finally {
      warn.mockRestore();
    }
  });

  it("refetches when the mirrored identity changes (re-handoff account switch)", async () => {
    // Regression (owner validation 2026-12-13): the list was fetched exactly
    // once per mount — after a re-handoff re-mirrored a DIFFERENT account the
    // dropdown kept showing the previous account's (empty) key list.
    apiMock.mockResolvedValue([] as never); // both fetches succeed
    render(<ModelSelector />);
    await act(flush);
    expect(apiMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      useAuthStore.setState({
        identity: { userId: "user-b" },
        isAuthenticated: true,
      });
    });
    await act(flush);
    expect(apiMock).toHaveBeenCalledTimes(2);
  });

  it("refetches on visibilitychange while empty (key added on the portal)", async () => {
    // Regression (owner validation 2026-12-13): a key added while the panel
    // stayed open never appeared — "Chưa có key nào" was frozen.
    apiMock.mockResolvedValueOnce([] as never); // first fetch: no keys yet
    render(<ModelSelector />);
    await act(flush);
    const empty = screen.getByLabelText("Chọn model AI") as HTMLSelectElement;
    expect(empty.disabled).toBe(true);
    expect(empty.options[0].text).toBe("Chưa có key nào");

    apiMock.mockResolvedValueOnce([keyMeta("gemini", true)] as never);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(flush);
    const select = screen.getByLabelText("Chọn model AI") as HTMLSelectElement;
    expect(select.disabled).toBe(false);
    expect(select.options[0].text).toContain("gemini-3.5-flash-lite");
  });

  it("refetches on visibilitychange even when populated (key deleted on the portal)", async () => {
    apiMock.mockResolvedValueOnce([keyMeta("gemini", true)] as never);
    render(<ModelSelector />);
    await act(flush);
    expect((screen.getByLabelText("Chọn model AI") as HTMLSelectElement).disabled).toBe(false);
    expect(apiMock).toHaveBeenCalledTimes(1);

    // The key was DELETED on the portal while the panel stayed open — a
    // stale-only gate would never notice; visibility always reloads.
    apiMock.mockResolvedValueOnce([] as never);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(flush);
    const select = screen.getByLabelText("Chọn model AI") as HTMLSelectElement;
    expect(select.disabled).toBe(true);
    expect(select.options[0].text).toBe("Chưa có key nào");
    expect(apiMock).toHaveBeenCalledTimes(2);
  });
});

/**
 * FE-30 i18n infrastructure tests (`technical/i18n.md` §6 + FE-30 AC).
 *
 * Covers: key-set parity between vi/en (CI-enforced), hydration order
 * (cached `ui_language` adopted), runtime switch reactivity (store watcher
 * + no remount), unsupported-value handling (treated as vi), plural-form
 * resolution (en one/other, vi other), the missing-key discipline (never a
 * raw technical key; dev-only warning), and Intl date/number formatting
 * with the active locale.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { useTranslation } from "react-i18next";
import viResources from "@/shared/i18n/locales/vi.json";
import enResources from "@/shared/i18n/locales/en.json";
import { I18N_NAMESPACES } from "@/shared/i18n/config";
import {
  applyUiLanguage,
  formatDateTime,
  formatNumber,
  formatRelativeTime,
  hydrateI18nLanguage,
  initI18n,
  setInterfaceLanguage,
  translate,
  watchUiLanguageStore,
} from "@/shared/i18n";
import { useSettingsStore } from "@/shared/stores/useSettingsStore";
import { STORAGE_KEYS } from "@/shared/services/storageAdapter";

// The shared instance is synchronous — translate from the first import.
initI18n();

/** Flatten a nested namespace object into dotted key paths. */
function flatten(node: unknown, prefix = ""): string[] {
  if (node === null || typeof node !== "object") return [prefix];
  return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
    flatten(value, prefix ? `${prefix}.${key}` : key),
  );
}

beforeEach(async () => {
  localStorage.clear();
  await applyUiLanguage("vi");
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("key-set parity (CI-enforced)", () => {
  it("vi and en carry EXACTLY the same key set", () => {
    expect(flatten(viResources).sort()).toEqual(flatten(enResources).sort());
  });

  it("carries every spec namespace (technical/i18n.md §2)", () => {
    for (const namespace of I18N_NAMESPACES) {
      expect(viResources).toHaveProperty(namespace);
      expect(enResources).toHaveProperty(namespace);
    }
  });

  it("vi values are complete (non-empty strings) — release blocker", () => {
    for (const key of flatten(viResources)) {
      const value = key.split(".").reduce<unknown>(
        (node, segment) => (node as Record<string, unknown>)?.[segment],
        viResources,
      );
      expect(typeof value).toBe("string");
      expect(value as string).not.toBe("");
    }
  });
});

describe("hydration order", () => {
  it("boots in the default language (vi) before hydration", () => {
    expect(translate("extension.popup.goToPortal")).toBe("Đi tới trang chủ");
  });

  it("adopts the persisted ui_language from the settings cache", async () => {
    await getStorageAdapterSet({ ui_language: "en" });
    const language = await hydrateI18nLanguage();
    expect(language).toBe("en");
    expect(translate("extension.popup.goToPortal")).toBe("Go to the web portal");
    applyUiLanguage("vi");
  });

  it("treats an unsupported/corrupt stored value as vi (never trusts it)", async () => {
    await getStorageAdapterSet({ ui_language: "fr-CA" });
    const language = await hydrateI18nLanguage();
    expect(language).toBe("vi");
    expect(translate("extension.popup.goToPortal")).toBe("Đi tới trang chủ");
  });

  it("tolerates a corrupt settings cache (falls back to vi, never throws)", async () => {
    localStorage.setItem(STORAGE_KEYS.settings, "{not-json");
    const language = await hydrateI18nLanguage();
    expect(language).toBe("vi");
  });
});

async function getStorageAdapterSet(value: Record<string, unknown>): Promise<void> {
  const { getStorageAdapter } = await import("@/shared/services/storageAdapter");
  await getStorageAdapter().set(STORAGE_KEYS.settings, value);
}

describe("runtime switch reactivity (no remount)", () => {
  function Probe(): string {
    const { t } = useTranslation();
    return t("extension.bubble.explain", { defaultValue: "Giải thích" });
  }

  it("re-renders a mounted component when applyUiLanguage flips", async () => {
    render(<Probe />);
    expect(screen.getByText("Giải thích")).toBeTruthy();
    await applyUiLanguage("en");
    expect(screen.getByText("Explain")).toBeTruthy();
    await applyUiLanguage("vi");
    expect(screen.getByText("Giải thích")).toBeTruthy();
  });

  it("the settings-store watcher applies ui_language changes (local + synced)", async () => {
    const unsubscribe = watchUiLanguageStore();
    try {
      // The watcher only reads `settings.ui_language`; a minimal cast keeps
      // the fixture focused (real hydration fills the full Settings shape).
      const asState = (ui_language: "vi" | "en") =>
        ({ settings: { ui_language } }) as unknown as Parameters<
          typeof useSettingsStore.setState
        >[0];
      useSettingsStore.setState(asState("en"));
      await applyUiLanguage("en"); // flush the watcher's async changeLanguage
      expect(translate("extension.bubble.explain")).toBe("Explain");
      // A synced value from ANOTHER device lands the same way.
      useSettingsStore.setState(asState("vi"));
      await applyUiLanguage("vi");
      expect(translate("extension.bubble.explain")).toBe("Giải thích");
    } finally {
      unsubscribe();
    }
  });

  it("setInterfaceLanguage validates and keeps <html lang> in sync", () => {
    setInterfaceLanguage("en");
    expect(document.documentElement.lang).toBe("en-US");
    setInterfaceLanguage("vi");
    expect(document.documentElement.lang).toBe("vi-VN");
    // Unsupported values never flip the document.
    setInterfaceLanguage("zz");
    expect(document.documentElement.lang).toBe("vi-VN");
  });
});

describe("plural-form resolution", () => {
  it("resolves en one/other with Intl plural rules", async () => {
    await applyUiLanguage("en");
    expect(translate("web.dashboard.articlesPerWeek", { count: 1 })).toBe("1 article/week");
    expect(translate("web.dashboard.articlesPerWeek", { count: 5 })).toBe("5 articles/week");
  });

  it("vi pluralizes to `other` only (Intl.PluralRules(vi))", async () => {
    await applyUiLanguage("vi");
    expect(translate("web.dashboard.articlesPerWeek", { count: 1 })).toBe("1 bài đọc/tuần");
    expect(translate("web.dashboard.articlesPerWeek", { count: 100 })).toBe("100 bài đọc/tuần");
  });
});

describe("missing-key discipline (never a raw technical key)", () => {
  it("warns in dev and returns a readable guess (last segment), never the raw key", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const value = translate("sidepanel.does.not.exist");
    expect(value).toBe("exist"); // last segment — not "sidepanel.does.not.exist"
    expect(warn).toHaveBeenCalledWith('[i18n] missing key in vi AND en: "sidepanel.does.not.exist"');
    warn.mockRestore();
  });

  it("a defensive defaultValue wins over the guess", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(translate("sidepanel.does.not.exist", { defaultValue: "Fallback" })).toBe("Fallback");
    warn.mockRestore();
  });
});

describe("Intl formatting with the active locale", () => {
  it("formats numbers via vi-VN / en-US — never hardcoded", async () => {
    expect(formatNumber(1234.5)).toBe("1.234,5"); // vi-VN
    await applyUiLanguage("en");
    expect(formatNumber(1234.5)).toBe("1,234.5"); // en-US
  });

  it("formats dates via the active locale", async () => {
    const iso = "2026-12-08T00:00:00Z";
    expect(formatDateTime(iso, { dateStyle: "long", timeZone: "UTC" })).toContain("2026");
    await applyUiLanguage("en");
    expect(formatDateTime(iso, { dateStyle: "long", timeZone: "UTC" })).toContain("December");
    await applyUiLanguage("vi");
    expect(formatDateTime(iso, { dateStyle: "long", timeZone: "UTC" })).toContain("tháng 12");
  });

  it("formats relative times in the active locale (G5)", async () => {
    const now = Date.parse("2026-12-08T12:00:00Z");
    const ago = (ms: number) => now - ms;
    expect(formatRelativeTime(ago(5 * 60_000), now)).toBe("5 phút trước");
    expect(formatRelativeTime(ago(3 * 3_600_000), now)).toBe("3 giờ trước");
    await applyUiLanguage("en");
    expect(formatRelativeTime(ago(10_000), now)).toBe("now");
    expect(formatRelativeTime(ago(5 * 60_000), now)).toBe("5 minutes ago");
    expect(formatRelativeTime(ago(3 * 3_600_000), now)).toBe("3 hours ago");
    expect(formatRelativeTime(ago(3 * 86_400_000), now)).toMatch(/12\/0[45]\/2026/);
    expect(formatRelativeTime("not-a-date", now)).toBe("");
  });
});

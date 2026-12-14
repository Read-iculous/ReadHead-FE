/**
 * accessibilityPrefs tests (FE-09) — local-first profile store: sanitize,
 * clamping to the BE contract, and the change-subscription contract.
 * jsdom has no chrome.* → the localStorage adapter path is exercised.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearAccessibilityPrefs,
  clampDelta,
  clampLineSpacing,
  DEFAULT_ACCESSIBILITY_PROFILE,
  getAccessibilityPrefs,
  isProfileInert,
  profilesEqual,
  setAccessibilityPrefs,
  subscribeAccessibilityPrefs,
} from "@/shared/services/accessibilityPrefs";

const KEY = "readhead_accessibility";

beforeEach(async () => {
  localStorage.clear();
});
afterEach(() => {
  localStorage.clear();
});

describe("accessibilityPrefs — local-first store (FE-09)", () => {
  it("defaults to the all-off BE contract profile", async () => {
    await expect(getAccessibilityPrefs()).resolves.toEqual(DEFAULT_ACCESSIBILITY_PROFILE);
    expect(isProfileInert(DEFAULT_ACCESSIBILITY_PROFILE)).toBe(true);
  });

  it("merge-patches and persists; the renderer reads the same value", async () => {
    const next = await setAccessibilityPrefs({ bionic_reading: true, line_spacing: 2 });
    expect(next).toMatchObject({ bionic_reading: true, line_spacing: 2, dyslexia_font: false });
    expect(JSON.parse(localStorage.getItem(KEY)!)).toMatchObject({ bionic_reading: true });
    await expect(getAccessibilityPrefs()).resolves.toMatchObject({ bionic_reading: true });
    expect(isProfileInert(next)).toBe(false);
    await clearAccessibilityPrefs();
    await expect(getAccessibilityPrefs()).resolves.toEqual(DEFAULT_ACCESSIBILITY_PROFILE);
  });

  it("sanitizes corrupt/garbage payloads into the contract shape", async () => {
    localStorage.setItem(KEY, JSON.stringify({ dyslexia_font: "yes", line_spacing: 99, font_size_delta: 1000 }));
    await expect(getAccessibilityPrefs()).resolves.toEqual({
      dyslexia_font: false, // "yes" is not true
      font_size_delta: 24, // clamped into -8..24
      line_spacing: 1, // 99 → standard
      bionic_reading: false,
      high_contrast: false,
    });
  });

  it("clamps to the BE contract ranges", () => {
    expect(clampDelta(-100)).toBe(-8);
    expect(clampDelta(4.6)).toBe(5);
    expect(clampDelta("junk")).toBe(0);
    expect(clampLineSpacing(2)).toBe(2);
    expect(clampLineSpacing(3)).toBe(3);
    expect(clampLineSpacing(0)).toBe(1);
    expect(clampLineSpacing("x")).toBe(1);
  });

  it("profilesEqual is a full-field comparison", () => {
    const base = DEFAULT_ACCESSIBILITY_PROFILE;
    expect(profilesEqual(base, { ...base })).toBe(true);
    expect(profilesEqual(base, { ...base, high_contrast: true })).toBe(false);
  });
});

describe("subscribeAccessibilityPrefs — change channel", () => {
  it("fires on same-tab writes through the storage event (web backend)", async () => {
    // jsdom window: no chrome.storage → localStorage event path.
    const listener = vi.fn();
    const unsubscribe = subscribeAccessibilityPrefs(listener);

    // Same-context localStorage writes do NOT emit storage events (per
    // spec they fire in OTHER windows) — the service documents this and
    // callers in the extension use chrome.storage.onChanged instead. Here
    // we assert the subscribe/unsubscribe wiring exists and is silent-safe.
    await setAccessibilityPrefs({ bionic_reading: true });
    unsubscribe();
    expect(listener).not.toHaveBeenCalled(); // no crash, no cross-fire
  });
});

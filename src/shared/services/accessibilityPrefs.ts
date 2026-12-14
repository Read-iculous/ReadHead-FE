/**
 * Accessibility preferences (FE-09) — LOCAL-FIRST profile store.
 *
 * Decision (2026-12-07, user-confirmed): the accessibility profile is the
 * one settings slice that must apply with ZERO backend dependency — the
 * old build pulled `accessibility_profile` from `GET /users/me/settings`,
 * so toggles silently did nothing while signed out or when the BE was
 * down. This service keeps the profile in `chrome.storage.local`
 * (`readhead_accessibility`), every surface reads it directly:
 *
 *   Popup toggle (FE-41) ──set──▶ chrome.storage.local
 *                                     │ storage.onChanged
 *                                     ▼
 *   AccessibilityRenderer (every content script, every tab) applies/reverts
 *
 * Sync policy: the BE contract type `AccessibilityProfile` (FE-03) is
 * reused verbatim, so `useSettingsStore` can MIRROR the server profile
 * into this store after hydrate/update (BE → local direction). The
 * local → BE direction is the toggle UI's job (FE-41: `settings.update({
 * accessibility_profile })` while authed). Until then a local-only edit
 * is never clobbered — `hydrate()` only mirrors when a session exists.
 */
import type { AccessibilityProfile } from "@/shared/types/settings";
import { getStorageAdapter, STORAGE_KEYS } from "./storageAdapter";

/** BE-35 contract defaults (all enhancements off, standard spacing). */
export const DEFAULT_ACCESSIBILITY_PROFILE: AccessibilityProfile = {
  dyslexia_font: false,
  font_size_delta: 0,
  line_spacing: 1,
  bionic_reading: false,
  high_contrast: false,
};

/** True when the profile turns on no in-page typography at all. */
export function isProfileInert(profile: AccessibilityProfile): boolean {
  return (
    !profile.dyslexia_font &&
    !profile.bionic_reading &&
    profile.line_spacing === DEFAULT_ACCESSIBILITY_PROFILE.line_spacing &&
    profile.font_size_delta === 0
  );
}

export function profilesEqual(a: AccessibilityProfile, b: AccessibilityProfile): boolean {
  return (
    a.dyslexia_font === b.dyslexia_font &&
    a.font_size_delta === b.font_size_delta &&
    a.line_spacing === b.line_spacing &&
    a.bionic_reading === b.bionic_reading &&
    a.high_contrast === b.high_contrast
  );
}

function sanitize(raw: unknown): AccessibilityProfile {
  const source = (raw ?? {}) as Partial<AccessibilityProfile>;
  return {
    dyslexia_font: source.dyslexia_font === true,
    font_size_delta: clampDelta(source.font_size_delta),
    line_spacing: clampLineSpacing(source.line_spacing),
    bionic_reading: source.bionic_reading === true,
    high_contrast: source.high_contrast === true,
  };
}

/** BE contract: integer -8..24 — anything else falls back to 0. */
export function clampDelta(value: unknown): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 0;
  return Math.min(24, Math.max(-8, n));
}

/** BE contract: integer 1..3 → unknown/garbage values fall back to standard. */
export function clampLineSpacing(value: unknown): 1 | 2 | 3 {
  if (value === 2 || value === 3) return value;
  return 1;
}

/** Read the persisted profile; missing/corrupt data yields the defaults. */
export async function getAccessibilityPrefs(): Promise<AccessibilityProfile> {
  const raw = await getStorageAdapter().get<AccessibilityProfile>(STORAGE_KEYS.accessibility);
  return sanitize(raw ?? DEFAULT_ACCESSIBILITY_PROFILE);
}

/** Merge-patch and persist the profile; returns the effective value. */
export async function setAccessibilityPrefs(
  patch: Partial<AccessibilityProfile>,
): Promise<AccessibilityProfile> {
  const current = await getAccessibilityPrefs();
  const next = sanitize({ ...current, ...patch });
  await getStorageAdapter().set(STORAGE_KEYS.accessibility, next);
  return next;
}

/** Drop the persisted profile (logout hygiene, tests). */
export async function clearAccessibilityPrefs(): Promise<void> {
  await getStorageAdapter().remove(STORAGE_KEYS.accessibility);
}

/**
 * Subscribe to profile changes in this context.
 * - Extension: `chrome.storage.onChanged` (fires in EVERY content script of
 *   every open tab the instant any surface writes — no SW wake-up needed).
 * - Web/tests: `storage` events on the localStorage adapter key.
 * Returns an unsubscribe function.
 */
export function subscribeAccessibilityPrefs(
  onChange: (profile: AccessibilityProfile) => void,
): () => void {
  const key = STORAGE_KEYS.accessibility;
  if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ): void => {
      if (areaName !== "local" || !(key in changes)) return;
      onChange(sanitize(changes[key]?.newValue));
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }
  if (typeof window !== "undefined" && typeof localStorage !== "undefined") {
    const listener = (event: StorageEvent): void => {
      if (event.key !== key) return;
      let parsed: unknown;
      try {
        parsed = event.newValue ? JSON.parse(event.newValue) : null;
      } catch {
        parsed = undefined;
      }
      onChange(sanitize(parsed ?? DEFAULT_ACCESSIBILITY_PROFILE));
    };
    window.addEventListener("storage", listener);
    return () => window.removeEventListener("storage", listener);
  }
  return () => undefined;
}

/**
 * Portal → extension settings sync, worker side (L3).
 *
 * The worker is the one extension context that is always reachable — no
 * side panel, bubble or popup needs to be open — so it keeps the shared
 * settings cache fresh: `refreshSettingsCache()` pulls
 * `GET /users/me/settings` into `STORAGE_KEYS.settings`. Content scripts and
 * pages already follow `chrome.storage` changes, so a portal-side change
 * (blacklist, Privacy Mode, proactive, auto-quiz, presentation…) applies
 * without opening any extension UI.
 */
import { api } from "@/shared/services/apiClient";
import { getIdentityStore } from "@/shared/services/identity";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import type { Settings } from "@/shared/types/settings";

/**
 * Pull the server settings into the shared cache. Returns false when there
 * is no identity or the request failed (the cache is left untouched).
 */
export async function refreshSettingsCache(): Promise<boolean> {
  try {
    if (!(await getIdentityStore().read())) return false;
    const settings = await api<Settings>("/users/me/settings");
    await getStorageAdapter().set(STORAGE_KEYS.settings, settings);
    return true;
  } catch {
    return false; // offline / 401 / BE down — keep the last known settings
  }
}

/** Minimum gap between tab-activation-driven refreshes. */
export const SETTINGS_REFRESH_MIN_GAP_MS = 60_000;
let lastSettingsRefresh = Number.NEGATIVE_INFINITY;

/** Throttled variant for frequent triggers (tab activation). */
export function refreshSettingsCacheThrottled(now: number = Date.now()): Promise<boolean> {
  if (now - lastSettingsRefresh < SETTINGS_REFRESH_MIN_GAP_MS) return Promise.resolve(false);
  lastSettingsRefresh = now;
  return refreshSettingsCache();
}

/** Test hook: reset the throttle window. */
export function resetSettingsRefreshThrottle(): void {
  lastSettingsRefresh = Number.NEGATIVE_INFINITY;
}

/**
 * L3 triggers besides the 15-min alarm and the portal's push: browser
 * start, every worker wake (throttled) and tab activation (throttled), so a
 * portal change lands within a minute of the reader switching tabs.
 */
export function registerSettingsRefresh(): void {
  chrome.runtime.onStartup.addListener(() => {
    void refreshSettingsCache();
  });
  chrome.tabs.onActivated.addListener(() => {
    void refreshSettingsCacheThrottled();
  });
  void refreshSettingsCacheThrottled();
}

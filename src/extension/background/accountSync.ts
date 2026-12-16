/**
 * Portal ↔ extension account & settings sync, worker side (L8 + L3).
 *
 * The worker is the one extension context that is always reachable — no
 * side panel, bubble or popup needs to be open — so everything that must
 * happen "even when nothing is open" lives here:
 *
 *  - signOutExtension(): the portal signed out / changed the password /
 *    deleted the account (external `READHEAD_LOGOUT`), or the reader pressed
 *    "Đăng xuất" in the extension. Identity + refresh token are dropped, the
 *    per-user local data is purged, and every surface is told to follow
 *    (pages via runtime messaging, content scripts via tabs messaging — a
 *    worker never receives its own runtime broadcasts).
 *  - adoptHandoffIdentity(): a verified token handoff for ANOTHER account
 *    purges the previous account's local data before the new identity is
 *    written (FR-ACC-04) — and writes it here, so the switch happens even
 *    while no panel is open.
 *  - refreshSettingsCache(): pulls `GET /users/me/settings` into the shared
 *    cache. Content scripts and pages already follow `chrome.storage`
 *    changes, so a portal-side change (blacklist, Privacy Mode, proactive,
 *    auto-quiz, presentation…) applies without opening any extension UI.
 *
 * Signing out of the extension is LOCAL ONLY: the extension shares the
 * portal's server session (the handoff passes the portal's own token pair),
 * so revoking it server-side would sign the portal out too.
 */
import { api } from "@/shared/services/apiClient";
import {
  getRefreshToken,
  purgeSession as purgeTokenSession,
} from "@/shared/services/extensionTokenStore";
import { getIdentityStore } from "@/shared/services/identity";
import { purgeLocalSessionData, type PurgeReason } from "@/shared/services/sessionPurgeService";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import type { Settings } from "@/shared/types/settings";
import { sendMessage, sendToTab } from "./messageBus";

/** Relay the purge to every open web tab's content scripts (best-effort). */
export async function relayPurgeToTabs(reason: PurgeReason): Promise<void> {
  try {
    const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
    await Promise.allSettled(
      tabs
        .filter((tab) => tab.id !== undefined)
        .map((tab) => sendToTab(tab.id as number, { type: "ACTION_PURGE_SESSION", reason })),
    );
  } catch {
    // No tabs API (tests) or no tabs — nothing to relay.
  }
}

async function purgeEverywhereFromWorker(reason: PurgeReason): Promise<void> {
  await purgeLocalSessionData(reason);
  // storageDone: pages reset memory only — their own storage purge would
  // race the writes that follow an account switch (identity, settings,
  // the incoming refresh token).
  await sendMessage({ type: "ACTION_PURGE_SESSION", reason, storageDone: true }).catch(
    () => undefined,
  );
  await relayPurgeToTabs(reason);
}

/** Sign the extension out locally and make every surface follow. */
export async function signOutExtension(reason: PurgeReason = "logout"): Promise<void> {
  await getIdentityStore().clear();
  purgeTokenSession();
  await purgeEverywhereFromWorker(reason);
}

/**
 * Adopt the verified handoff user as the extension identity. A different
 * account first purges the previous one's local data; the same account is
 * a no-op. The api-origin override (custom server) is kept.
 */
export async function adoptHandoffIdentity(userId: string): Promise<"same" | "switched" | "adopted"> {
  const current = await getIdentityStore().read();
  if (current?.userId === userId) return "same";
  if (current) {
    // The handoff already stored the NEW account's refresh token; the purge
    // wipes that key with the rest of user A's data — carry it across.
    const incomingRefresh = await getRefreshToken();
    await purgeEverywhereFromWorker("logout");
    if (incomingRefresh) {
      await getStorageAdapter().set(STORAGE_KEYS.extensionRefresh, incomingRefresh);
    }
  }
  await getIdentityStore().write({ userId, apiOrigin: current?.apiOrigin });
  void refreshSettingsCache();
  return current ? "switched" : "adopted";
}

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

/**
 * Domain privacy gate (FE-16) — background enforcement + toolbar badge.
 *
 * The blacklisted-domain blacklist lives in the cached BE settings
 * (`readhead_settings`, Auth-Gated). This worker module:
 *  - computes the blocked state for a tab URL (pure, testable);
 *  - grays the toolbar action out per-tab (⊘ badge, gray background) for
 *    blacklisted domains — "Extension icon grays out" (spec scenario);
 *  - the actual ZERO-DOM-INJECTION enforcement lives in the content script
 *    (per-frame: top page AND every iframe checks its own origin — see
 *    content/index.ts `startDomainGate`), because the worker cannot see
 *    frame origins without extra permissions.
 *
 * Stateless-worker discipline (ADR-02): patterns are re-read from storage
 * on every evaluation — nothing module-level survives worker termination.
 */
import { isBlacklistedUrl } from "@/shared/services/domainBlacklist";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";

/**
 * F01-C10 (owner decision 2026-12-14): missing settings cache (never
 * synced / storage error) → fail CLOSED — the badge mirrors the content
 * script's gate so the toolbar never promises a feature the privacy gate
 * is refusing. A synced cache with an empty list is a known allow-all.
 */
async function cachedBlacklistPatterns(): Promise<string[] | null> {
  try {
    const cached = await getStorageAdapter().get<{ blacklisted_domains?: string[] }>(
      STORAGE_KEYS.settings,
    );
    if (!cached) return null; // never synced → fail closed
    return cached.blacklisted_domains ?? [];
  } catch {
    return null; // storage error → fail closed
  }
}

/** Pure decision used by the badge writer and tests. */
export function isTabPrivacyBlocked(
  url: string | null | undefined,
  patterns: string[] | null,
): boolean {
  if (!url) return false;
  // Chrome internal pages have no meaningful blacklist semantics.
  if (!/^https?:/i.test(url)) return false;
  if (patterns === null) return true; // F01-C10 fail-closed pre-sync
  return isBlacklistedUrl(url, patterns);
}

async function updateBadgeForTab(tabId: number): Promise<void> {
  let url: string | null;
  try {
    const tab = await chrome.tabs.get(tabId);
    url = tab.url ?? null;
  } catch {
    return; // tab gone — nothing to badge
  }
  const blocked = isTabPrivacyBlocked(url, await cachedBlacklistPatterns());
  try {
    if (blocked) {
      await chrome.action.setBadgeBackgroundColor({ tabId, color: "#9ca3af" });
      await chrome.action.setBadgeText({ tabId, text: "⊘" });
    } else {
      await chrome.action.setBadgeText({ tabId, text: "" });
    }
  } catch {
    // Toolbar API unavailable in some contexts — badge is cosmetic.
  }
}

/**
 * Register the badge lifecycle: tab activation/navigation and blacklist
 * settings changes all re-evaluate the visible tab (and the newly active
 * one). Called once from the background index at worker boot.
 */
export function initDomainGate(): void {
  if (typeof chrome === "undefined") return;

  chrome.tabs?.onActivated?.addListener((info) => {
    void updateBadgeForTab(info.tabId);
  });

  chrome.tabs?.onUpdated?.addListener((tabId, changeInfo) => {
    // URL changes mid-navigation re-evaluate (SPA full reloads included).
    if (changeInfo.status === "loading" || changeInfo.url !== undefined) {
      void updateBadgeForTab(tabId);
    }
  });

  if (chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[STORAGE_KEYS.settings]) return;
      // Blacklist edited → re-evaluate every open http(s) tab.
      chrome.tabs?.query?.({ url: ["http://*/*", "https://*/*"] })
        ?.then?.((tabs) => {
          for (const tab of tabs) {
            if (tab.id !== undefined) void updateBadgeForTab(tab.id);
          }
        })
        .catch?.(() => undefined);
    });
  }
}

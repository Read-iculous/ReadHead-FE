/**
 * Tab tracker (FE-06) — follows the active reading tab and broadcasts
 * `TAB_CONTEXT_SWITCHED` so every open Side Panel instance can filter by its
 * bound tabId (per-tab isolation, AGENTS.md Rule 4).
 *
 * Stateless worker discipline: the active tab id lives in
 * `chrome.storage.session` (dies with the browser session), never in a
 * module variable that an MV3 30-second termination would wipe.
 */
import { sendMessage } from "./messageBus";
import type { TabContextInfo } from "@/shared/types/messages";

const ACTIVE_TAB_KEY = "rh.activeTabId";

async function readActiveTabId(): Promise<number | null> {
  const record = await chrome.storage.session.get(ACTIVE_TAB_KEY);
  const value = record[ACTIVE_TAB_KEY];
  return typeof value === "number" ? value : null;
}

async function persistActiveTabId(tabId: number | null): Promise<void> {
  if (tabId === null) await chrome.storage.session.remove(ACTIVE_TAB_KEY);
  else await chrome.storage.session.set({ [ACTIVE_TAB_KEY]: tabId });
}

async function tabContextInfo(tabId: number): Promise<TabContextInfo | null> {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.url) return null;
    return {
      tabId,
      url: tab.url,
      title: tab.title ?? null,
    };
  } catch {
    // Tab closed between events — nothing to broadcast.
    return null;
  }
}

/** Register the tracker's listeners exactly once per worker boot. */
export function registerTabTracker(): void {
  chrome.tabs.onActivated.addListener(({ tabId }) => {
    void (async () => {
      await persistActiveTabId(tabId);
      const context = await tabContextInfo(tabId);
      if (context) await sendMessage({ type: "TAB_CONTEXT_SWITCHED", context });
    })();
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    // Only URL/title transitions matter (status:"loading" spam is ignored).
    if (changeInfo.url === undefined && changeInfo.title === undefined) return;
    void (async () => {
      if ((await readActiveTabId()) !== tabId) return;
      const context = await tabContextInfo(tabId);
      if (context) await sendMessage({ type: "TAB_CONTEXT_SWITCHED", context });
    })();
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    void (async () => {
      if ((await readActiveTabId()) === tabId) await persistActiveTabId(null);
    })();
  });
}

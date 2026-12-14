/**
 * Tab tracker (FE-06) — follows the active reading tab and broadcasts
 * `TAB_CONTEXT_SWITCHED` so every open Side Panel instance can filter by its
 * bound tabId (per-tab isolation, AGENTS.md Rule 4).
 *
 * Stateless worker discipline: the active tab id lives in
 * `chrome.storage.session` (dies with the browser session), never in a
 * module variable that an MV3 30-second termination would wipe.
 *
 * Active-tab seeding (real-stack F02 validation, 2026-12-15): a tab that is
 * ALREADY active never fires `tabs.onActivated` — after a worker restart, or
 * once the tracked tab closes, `rh.activeTabId` would stay null and the
 * `onUpdated` guard below would drop EVERY URL broadcast for it (the panel
 * stopped re-keying on SPA navigation). The tracker therefore seeds the id
 * at boot, self-heals null on an `onUpdated` whose tab is its window's
 * active tab, and promotes the next active tab when the tracked one closes.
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

/** Seed the tracker at boot (see module doc — null tracker drops broadcasts). */
export async function seedActiveTab(): Promise<void> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id !== undefined) await persistActiveTabId(tab.id);
  } catch {
    // No focused window yet (early boot) — the first onActivated seeds it.
  }
}

async function broadcastIfTracked(tabId: number): Promise<void> {
  const context = await tabContextInfo(tabId);
  if (context) await sendMessage({ type: "TAB_CONTEXT_SWITCHED", context });
}

/** Register the tracker's listeners exactly once per worker boot. */
export function registerTabTracker(): void {
  void seedActiveTab();

  chrome.tabs.onActivated.addListener(({ tabId }) => {
    void (async () => {
      await persistActiveTabId(tabId);
      await broadcastIfTracked(tabId);
    })();
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    // Only URL/title transitions matter (status:"loading" spam is ignored).
    if (changeInfo.url === undefined && changeInfo.title === undefined) return;
    void (async () => {
      const activeId = await readActiveTabId();
      if (activeId === null) {
        // Self-heal (module doc): adopt the updated tab when it is its
        // window's active tab — no onActivated ever fired for it.
        if (!tab?.active) return;
        await persistActiveTabId(tabId);
      } else if (activeId !== tabId) {
        return;
      }
      await broadcastIfTracked(tabId);
    })();
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    void (async () => {
      if ((await readActiveTabId()) !== tabId) return;
      // The tracked tab closed — promote the next active tab (if any)
      // instead of dropping tracking; null only when no window remains.
      let next: number | null;
      try {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        next = tab?.id ?? null;
      } catch {
        next = null;
      }
      await persistActiveTabId(next);
      if (next !== null) await broadcastIfTracked(next);
    })();
  });
}

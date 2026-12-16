/**
 * Reading-session registry hygiene (L6) — the worker owns the lifetime of
 * `readhead.tabsession.<tabId>` records because it is the only context that
 * runs whether or not a Side Panel is open.
 *
 *  - `tabs.onRemoved`: the closed tab's sessions (and their chat caches) go.
 *  - Worker boot: records of tab ids that are not open right now go. After a
 *    browser restart Chrome renumbers tabs from scratch, so a record left by
 *    yesterday's tab 12 must never be inherited by today's unrelated tab 12.
 *    Mid-session worker restarts are safe: live tabs keep their ids.
 */
import { getStorageAdapter, type KvStorage } from "@/shared/services/storageAdapter";
import { dropTabSessions, sweepClosedTabSessions } from "@/shared/services/tabSession";

export async function sweepTabSessionsNow(storage: KvStorage): Promise<number> {
  let open: Set<number>;
  try {
    const tabs = await chrome.tabs.query({});
    open = new Set(tabs.flatMap((tab) => (tab.id === undefined ? [] : [tab.id])));
  } catch {
    return 0; // cannot tell which tabs are live — never drop blindly
  }
  return sweepClosedTabSessions(storage, open);
}

/** Register once per worker boot (top level of the service worker). */
export function registerTabSessionJanitor(storage: KvStorage = getStorageAdapter()): void {
  chrome.tabs.onRemoved.addListener((tabId) => {
    void dropTabSessions(storage, tabId);
  });
  void sweepTabSessionsNow(storage);
}

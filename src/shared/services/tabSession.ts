/**
 * Per-tab reading-session registry (FE-11/FE-33) — the single source of
 * truth for `readhead.tabsession.<tabId>`.
 *
 * Every tab carries one client-generated `reading_session_id`. The Side
 * Panel (FE-11 TabIsolationCoordinator) and the FE-33 in-page quick-action
 * runner (content script) MUST resolve the SAME id for the same tab —
 * otherwise a toast turn lands in a conversation the panel never shows.
 * The registry therefore lives in the shared storage adapter
 * (`chrome.storage.local` in extension contexts), keyed by tabId with
 * identical lifetime semantics (dies with the browser session; the panel's
 * coordinator also clears the key on `tabs.onRemoved`).
 *
 * Extracted from tabIsolation.ts so the content script imports a shared
 * service, never panel code (layering: content → shared only).
 */
import type { UUID } from "@/shared/types/api";
import type { KvStorage } from "@/shared/services/storageAdapter";

export interface TabSessionRecord {
  sessionId: UUID;
}

export function tabSessionKey(tabId: number): string {
  return `readhead.tabsession.${tabId}`;
}

/**
 * Resolve the tab's existing reading session id or mint + persist a fresh
 * one. Storage hiccups never crash the caller: a failed persist still
 * returns the in-memory id (this generation only), mirroring the panel
 * coordinator's fail-open discipline.
 */
export async function getOrCreateTabSessionId(
  storage: KvStorage,
  tabId: number,
  uuid: () => UUID = () => crypto.randomUUID(),
): Promise<UUID> {
  const key = tabSessionKey(tabId);
  try {
    const existing = await storage.get<TabSessionRecord>(key);
    if (existing?.sessionId) return existing.sessionId;
  } catch {
    // Storage hiccup → fall through and mint a fresh id (never crash).
  }
  const sessionId = uuid();
  try {
    await storage.set<TabSessionRecord>(key, { sessionId });
  } catch {
    // Same: in-memory-only session this generation, still functional.
  }
  return sessionId;
}

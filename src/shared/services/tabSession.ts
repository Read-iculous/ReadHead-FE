/**
 * Per-tab reading-session registry (FE-11/FE-33) — the single source of
 * truth for `readhead.tabsession.<tabId>`.
 *
 * The Side Panel (FE-11 TabIsolationCoordinator) and the FE-33 in-page
 * quick-action runner (content script) MUST resolve the SAME id for the same
 * page in the same tab — otherwise a toast turn lands in a conversation the
 * panel never shows. The registry therefore lives in the shared storage
 * adapter (`chrome.storage.local` in extension contexts).
 *
 * One session per (tab, PAGE): the BE pins a conversation to the page_url it
 * started on and answers `TAB_CONTEXT_MISMATCH` when the same reading session
 * continues it from another URL. A tab therefore keeps a small most-recent-
 * last list of `{ pageKey, sessionId }` — following a link mints a fresh
 * session for the new page (FE-35 URL resumption then re-binds that page's
 * own conversation), and going Back returns to the old page's session.
 * Keeping several pages (not just the latest) also stops a same-tab iframe
 * (`all_frames` content script) from evicting the top page's session.
 *
 * Lifetime: the service worker drops a tab's record (and the chat caches of
 * its sessions) on `tabs.onRemoved`, and sweeps records of tabs that no
 * longer exist at every worker boot — browser restarts renumber tab ids, so
 * a leftover record must never be inherited by an unrelated new tab.
 *
 * Extracted from tabIsolation.ts so the content script imports a shared
 * service, never panel code (layering: content → shared only).
 */
import type { UUID } from "@/shared/types/api";
import { randomUUID } from "@/shared/utils/uuid";
import { STORAGE_KEYS, type KvStorage } from "@/shared/services/storageAdapter";
import { pageIdentityKey } from "@/shared/services/pageIdentity";

export const TAB_SESSION_PREFIX = STORAGE_KEYS.tabSessionPrefix;
const CHAT_KEY_PREFIX = STORAGE_KEYS.chatPrefix;

/** Pages remembered per tab; the least recently used one is evicted. */
export const MAX_PAGES_PER_TAB = 8;

export interface TabPageSession {
  pageKey: string;
  sessionId: UUID;
}

export interface TabSessionRecord {
  /** Most recently used last. */
  pages: TabPageSession[];
}

/** Pre-L1 shape (one session per tab, URL-agnostic) — read for cleanup only. */
interface LegacyTabSessionRecord {
  sessionId?: UUID;
}

export function tabSessionKey(tabId: number): string {
  return `${TAB_SESSION_PREFIX}${tabId}`;
}

function pagesOf(record: unknown): TabPageSession[] {
  const pages = (record as Partial<TabSessionRecord> | null)?.pages;
  if (!Array.isArray(pages)) return [];
  return pages.filter(
    (entry): entry is TabPageSession =>
      !!entry && typeof entry.pageKey === "string" && typeof entry.sessionId === "string",
  );
}

/** Every session id a stored record references (both shapes). */
function sessionIdsOf(record: unknown): string[] {
  const ids = pagesOf(record).map((entry) => entry.sessionId);
  const legacy = (record as LegacyTabSessionRecord | null)?.sessionId;
  if (typeof legacy === "string") ids.push(legacy);
  return ids;
}

async function dropChatCaches(storage: KvStorage, sessionIds: string[]): Promise<void> {
  await Promise.all(
    sessionIds.map((id) => storage.remove(`${CHAT_KEY_PREFIX}${id}`).catch(() => undefined)),
  );
}

async function readRecord(storage: KvStorage, tabId: number): Promise<unknown> {
  try {
    return await storage.get<unknown>(tabSessionKey(tabId));
  } catch {
    return null; // storage hiccup → behave as "no record" (never crash)
  }
}

/**
 * Resolve the reading session for `pageUrl` in `tabId`, minting + persisting
 * a fresh one when this tab has none for that page. Storage hiccups never
 * crash the caller: a failed persist still returns the in-memory id (this
 * generation only), mirroring the panel coordinator's fail-open discipline.
 */
export async function getOrCreateTabSessionId(
  storage: KvStorage,
  tabId: number,
  pageUrl: string,
  // F04: crypto.randomUUID is secure-context-only — http:// pages crash here.
  uuid: () => UUID = randomUUID,
): Promise<UUID> {
  const pageKey = pageIdentityKey(pageUrl);
  const record = await readRecord(storage, tabId);
  const pages = pagesOf(record);
  const hit = pages.find((entry) => entry.pageKey === pageKey);
  const sessionId = hit?.sessionId ?? uuid();

  const next = [...pages.filter((entry) => entry.pageKey !== pageKey), { pageKey, sessionId }];
  const evicted = next.slice(0, Math.max(0, next.length - MAX_PAGES_PER_TAB));
  const kept = next.slice(evicted.length);
  // Legacy record (pre-L1): its URL-agnostic session is the one that leaked
  // across pages — never adopt it; drop its chat cache with the upgrade.
  const legacy = (record as LegacyTabSessionRecord | null)?.sessionId;
  const orphaned = evicted.map((entry) => entry.sessionId);
  if (typeof legacy === "string" && !kept.some((entry) => entry.sessionId === legacy)) {
    orphaned.push(legacy);
  }

  const unchanged = hit !== undefined && pages[pages.length - 1] === hit && orphaned.length === 0;
  if (!unchanged) {
    try {
      await storage.set<TabSessionRecord>(tabSessionKey(tabId), { pages: kept });
      if (orphaned.length > 0) await dropChatCaches(storage, orphaned);
    } catch {
      // Same: in-memory-only session this generation, still functional.
    }
  }
  return sessionId;
}

/**
 * HeaderBar "clear conversation": forget THIS page's session in the tab (the
 * next resolve mints a fresh one) and drop its persisted chat cache.
 */
export async function forgetTabPageSession(
  storage: KvStorage,
  tabId: number,
  pageUrl: string,
): Promise<void> {
  const pageKey = pageIdentityKey(pageUrl);
  const pages = pagesOf(await readRecord(storage, tabId));
  const gone = pages.filter((entry) => entry.pageKey === pageKey);
  if (gone.length === 0) return;
  try {
    await storage.set<TabSessionRecord>(tabSessionKey(tabId), {
      pages: pages.filter((entry) => entry.pageKey !== pageKey),
    });
    await dropChatCaches(
      storage,
      gone.map((entry) => entry.sessionId),
    );
  } catch {
    // Best-effort: a stale entry only means the old session is reused.
  }
}

/** Tab closed → its sessions and their chat caches die with it. */
export async function dropTabSessions(storage: KvStorage, tabId: number): Promise<void> {
  const record = await readRecord(storage, tabId);
  try {
    await storage.remove(tabSessionKey(tabId));
    await dropChatCaches(storage, sessionIdsOf(record));
  } catch {
    // Best-effort; the boot sweep retries.
  }
}

/**
 * Drop the record of every tab id that is not open right now. Safe at any
 * worker boot: live tabs keep their ids across worker restarts, and after a
 * browser restart no previous tab id is live in its old meaning.
 */
export async function sweepClosedTabSessions(
  storage: KvStorage,
  openTabIds: ReadonlySet<number>,
): Promise<number> {
  let keys: string[];
  try {
    keys = await storage.keys();
  } catch {
    return 0;
  }
  let dropped = 0;
  for (const key of keys) {
    if (!key.startsWith(TAB_SESSION_PREFIX)) continue;
    const tabId = Number(key.slice(TAB_SESSION_PREFIX.length));
    if (Number.isInteger(tabId) && openTabIds.has(tabId)) continue;
    if (Number.isInteger(tabId)) await dropTabSessions(storage, tabId);
    else await storage.remove(key).catch(() => undefined);
    dropped += 1;
  }
  return dropped;
}

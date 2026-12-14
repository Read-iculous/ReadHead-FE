/**
 * Draft recovery service (FE-17) — the unified draft-key scheme
 * (known-issues §8): every prompt draft is debounced-autosaved (300ms) to
 * `chrome.storage.local` under `readhead_draft.<hash(page_url)>`.
 *
 * Why the key hashes ONLY the page URL: a closed-tab restore (Ctrl+Shift+T)
 * or browser relaunch mints a NEW `reading_session_id` — keying by it would
 * orphan every draft. The session id lives INSIDE the draft value instead.
 *
 * Discipline:
 *  - TTL 30 days + LRU cap 50: expired drafts are pruned lazily on load;
 *    the store evicts the least-recently-used beyond 50 entries.
 *  - Quota guard: `chrome.storage.local` is 10MB (Chrome ≥ 114) — usage is
 *    checked after writes and a warning fires at ≈80%. A single oversized
 *    draft is CAPPED with a `truncated` flag ("draft too large" chip) rather
 *    than silently failing the write.
 *  - Drafts are LOCAL-ONLY (FR-SYN-08): they never enter the sync outbox.
 *  - Drafts are always safe on auth 401 / disconnect — purge-on-logout is
 *    the ONLY thing that removes them intentionally (FR-ACC-04 handover).
 */
import { pageIdentityKey } from "@/shared/services/pageIdentity";
import { getStorageAdapter, STORAGE_KEYS } from "./storageAdapter";

export const DRAFT_DEBOUNCE_MS = 300;
export const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const DRAFT_LRU_CAP = 50;
/** Single-draft cap — beyond this the tail is dropped + `truncated` set. */
export const DRAFT_MAX_CHARS = 50_000;
/** Local quota (Chrome ≥ 114) and the ≈80% warning threshold. */
export const DRAFT_QUOTA_BYTES = 10 * 1024 * 1024;
export const DRAFT_QUOTA_WARN_BYTES = Math.floor(DRAFT_QUOTA_BYTES * 0.8);

export interface DraftRecord {
  page_url: string;
  draft: string;
  /** Session id at save time — informational, never part of the key. */
  reading_session_id: string | null;
  saved_at: number;
  last_used_at: number;
  /** True when the input exceeded DRAFT_MAX_CHARS and the tail was dropped. */
  truncated: boolean;
}

export type DraftLoadResult =
  | { record: DraftRecord; cleared: null }
  /** Expired (TTL) — removed during this load attempt. */
  | { record: null; cleared: "expired" }
  /** Nothing stored for this page. */
  | { record: null; cleared: null };

/** FNV-1a 32-bit — stable, dependency-free URL hash for the storage key. */
export function hashPageUrl(url: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < url.length; i += 1) {
    hash ^= url.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function draftKeyFor(pageUrl: string): string {
  // F11-C9: the key hashes page IDENTITY (fragment stripped) — a draft typed
  // at `…article#section` restores at `…article` (closed-tab restore often
  // drops the fragment).
  return `${STORAGE_KEYS.draftPrefix}${hashPageUrl(pageIdentityKey(pageUrl))}`;
}

const draftStorage = (): ReturnType<typeof getStorageAdapter> => getStorageAdapter();

function prefixKeys(all: string[]): string[] {
  return all.filter((key) => key.startsWith(STORAGE_KEYS.draftPrefix));
}

/** Quota callback registry (UI wires a warning chip / banner). */
type QuotaListener = (bytes: number) => void;
const quotaListeners = new Set<QuotaListener>();
export function onDraftQuotaWarning(listener: QuotaListener): () => void {
  quotaListeners.add(listener);
  return () => quotaListeners.delete(listener);
}

async function currentQuotaBytes(): Promise<number | null> {
  if (typeof chrome !== "undefined" && chrome.storage?.local?.getBytesInUse) {
    try {
      return await new Promise((resolve) => {
        chrome.storage.local.getBytesInUse(null, (bytes) => {
          void chrome.runtime.lastError;
          resolve(typeof bytes === "number" ? bytes : null);
        });
      });
    } catch {
      return null;
    }
  }
  // Web fallback (localStorage): sum stored lengths ×2 (UTF-16).
  try {
    let total = 0;
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key) total += (localStorage.getItem(key)?.length ?? 0) * 2;
    }
    return total;
  } catch {
    return null;
  }
}

/** Prune expired entries + enforce the LRU cap. Best-effort, never throws. */
async function pruneStore(): Promise<void> {
  const adapter = draftStorage();
  const keys = prefixKeys(await adapter.keys());
  if (keys.length === 0) return;
  const now = Date.now();
  const entries: Array<{ key: string; record: DraftRecord }> = [];
  for (const key of keys) {
    const record = await adapter.get<DraftRecord>(key);
    if (!record || typeof record.last_used_at !== "number") {
      await adapter.remove(key).catch(() => undefined); // corrupt → drop
      continue;
    }
    if (now - record.last_used_at > DRAFT_TTL_MS) {
      await adapter.remove(key).catch(() => undefined); // expired (TTL 30d)
      continue;
    }
    entries.push({ key, record });
  }
  if (entries.length <= DRAFT_LRU_CAP) return;
  entries.sort((a, b) => a.record.last_used_at - b.record.last_used_at);
  const evict = entries.slice(0, entries.length - DRAFT_LRU_CAP);
  for (const { key } of evict) await adapter.remove(key).catch(() => undefined);
}

async function checkQuota(): Promise<void> {
  const bytes = await currentQuotaBytes();
  if (bytes === null || bytes < DRAFT_QUOTA_WARN_BYTES) return;
  for (const listener of quotaListeners) listener(bytes);
}

/**
 * Persist a draft NOW (the debounced wrapper lives in the composer).
 * Caps oversized input with the `truncated` flag instead of failing.
 */
export async function writeDraft(
  pageUrl: string,
  text: string,
  readingSessionId: string | null,
): Promise<DraftRecord> {
  const key = draftKeyFor(pageUrl);
  const now = Date.now();
  const record: DraftRecord = {
    page_url: pageUrl,
    draft: text.slice(0, DRAFT_MAX_CHARS),
    reading_session_id: readingSessionId,
    saved_at: now,
    last_used_at: now,
    truncated: text.length > DRAFT_MAX_CHARS,
  };
  try {
    await draftStorage().set(key, record);
    await pruneStore();
    await checkQuota();
  } catch {
    // Quota/serialization failure never breaks typing — the in-memory draft
    // stays authoritative in the composer.
  }
  return record;
}

/** Load + lazy-expire a page's draft. Touches last_used_at (LRU). */
export async function loadDraft(pageUrl: string): Promise<DraftLoadResult> {
  const key = draftKeyFor(pageUrl);
  const adapter = draftStorage();
  const record = await adapter.get<DraftRecord>(key).catch(() => null);
  if (!record || typeof record.draft !== "string") return { record: null, cleared: null };
  if (Date.now() - record.last_used_at > DRAFT_TTL_MS) {
    await adapter.remove(key).catch(() => undefined);
    return { record: null, cleared: "expired" };
  }
  const touched: DraftRecord = { ...record, last_used_at: Date.now() };
  await adapter.set(key, touched).catch(() => undefined);
  return { record: touched, cleared: null };
}

/** Explicit removal — the composer consumed the draft (submit / clear). */
export async function deleteDraft(pageUrl: string): Promise<void> {
  await draftStorage().remove(draftKeyFor(pageUrl)).catch(() => undefined);
}

/** FE-17 session purge: remove EVERY draft (multi-account handover). */
export async function purgeAllDrafts(): Promise<number> {
  const adapter = draftStorage();
  const keys = prefixKeys(await adapter.keys().catch(() => [] as string[]));
  for (const key of keys) await adapter.remove(key).catch(() => undefined);
  return keys.length;
}

// ---------------------------------------------------------------------------
// Debounced autosave — one timer per page key (composer instance calls this
// on every keystroke; only the trailing write lands in storage).
// ---------------------------------------------------------------------------

const timers = new Map<string, ReturnType<typeof setTimeout>>();

export function scheduleDraftSave(
  pageUrl: string,
  text: string,
  readingSessionId: string | null,
  delayMs: number = DRAFT_DEBOUNCE_MS,
): void {
  const existing = timers.get(pageUrl);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    timers.delete(pageUrl);
    void writeDraft(pageUrl, text, readingSessionId);
  }, delayMs);
  timers.set(pageUrl, timer);
}

/** Test/purge helper: cancels every pending debounced write. */
export function cancelPendingDraftSaves(): void {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
}

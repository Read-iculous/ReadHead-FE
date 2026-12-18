/**
 * Unified async key-value storage abstraction (FE-05) — ADR-04 boundary
 * between synchronous Zustand UI state and persistent storage.
 *
 * One interface, two backends, identical behavior (AC):
 *  - Extension: `chrome.storage.local` / `chrome.storage.session` (MV3).
 *  - Web portal / preview / tests: `localStorage` / `sessionStorage`.
 *
 * Quota safety: `chrome.storage.local` QUOTA_BYTES failures evict stale
 * article-context caches (`readhead.article.*`) and retry once — the write
 * path never crashes the surface on a full disk.
 */
import { message } from "./messageCatalog";

/** Normalized top-level keys (AC: DevTools shows `readhead_auth`, `readhead_settings`). */
export const STORAGE_KEYS = {
  auth: "readhead_auth",
  settings: "readhead_settings",
  /** FE-09 local-first accessibility profile (applies with zero BE dependency). */
  accessibility: "readhead_accessibility",
  tabContext: "readhead_tabcontext",
  /** Per-tab article DOM-snapshot cache: `readhead.article.<tabKey>`. */
  articlePrefix: "readhead.article.",
  /** FE-11 per-tab, per-page reading session registry: `readhead.tabsession.<tabId>`. */
  tabSessionPrefix: "readhead.tabsession.",
  /**
   * F-QUIZ-COLD-OPEN: the worker's OPEN_QUIZ_PANEL persists a pending open
   * here BEFORE the runtime broadcast — the broadcast races the panel's cold
   * boot (the QUIZ_OPEN_REQUESTED listener may not exist yet), so the panel
   * drains this flag at mount. Session-scoped: dies with the browser.
   */
  pendingQuizOpen: "readhead.pendingQuizOpen",
  /** Per-session persisted chat timeline: `readhead.chat.<readingSessionId>`. */
  chatPrefix: "readhead.chat.",
  /** FE-11 active model selection for subsequent prompts. */
  activeModel: "readhead_active_model",
  /**
   * Last server default (provider+model) seen by `adoptServerDefault` —
   * change detection: a persisted pick that merely echoes the previous
   * default is not a deliberate choice (F-MODEL-1, owner report 14/12).
   */
  serverDefaultModel: "readhead_server_default_model",
  /**
   * FE-15/FE-41 device-local master switch (Spec v2 popup). Intentionally
   * NOT part of the BE-synced `Settings` — it is per-device by definition.
   */
  masterEnabled: "readhead_master_enabled",
  /**
   * FE-17 per-page prompt drafts: `readhead_draft.<hash(page_url)>` — the
   * unified draft-key scheme (known-issues §8): the key derives from the
   * page_url ONLY so a draft survives Ctrl+Shift+T closed-tab restore (a
   * restored tab mints a NEW reading_session_id); the session id lives
   * INSIDE the draft value, never in the key.
   */
  draftPrefix: "readhead_draft.",
  /**
   * FE-18 opaque sync cursor (Feature J): the server's `next_cursor` is
   * stored VERBATIM and echoed verbatim — never parsed/constructed.
   */
  syncCursor: "readhead_sync_cursor",
  /** FE-18 local synced cache (conversations + highlights, versioned). */
  syncCache: "readhead_sync_cache",
  /**
   * FE-25 first-run onboarding progress (`{ step, onboarding_completed,
   * draft }`). LOCAL-ONLY by contract — never part of `/sync` payloads; a
   * second device re-runs the (fast-path) wizard locally.
   */
  onboarding: "readhead_onboarding",
  /**
   * FE-37 extension JWT refresh token (`chrome.storage.local` in the
   * extension via this adapter; localStorage in web/preview/tests). The
   * ACCESS token is NEVER persisted — in-memory only, like the web portal.
   */
  extensionRefresh: "readhead_ext_refresh",
} as const;

export interface KvStorage {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

export class StorageQuotaError extends Error {
  constructor(cause: unknown) {
    super(message("common.errors.storageFull", "Bộ nhớ đệm đã đầy. Dữ liệu article cũ đã được dọn bớt, thử lại."), { cause });
    this.name = "StorageQuotaError";
  }
}

// ---------------------------------------------------------------------------
// Web backend
// ---------------------------------------------------------------------------

export function createWebStorageAdapter(webStorage: Storage): KvStorage {
  return {
    async get<T>(key: string): Promise<T | null> {
      const raw = webStorage.getItem(key);
      if (raw === null) return null;
      try {
        return JSON.parse(raw) as T;
      } catch {
        // Corrupted entry — treat as missing, never crash hydration.
        webStorage.removeItem(key);
        return null;
      }
    },
    async set<T>(key: string, value: T): Promise<void> {
      webStorage.setItem(key, JSON.stringify(value));
    },
    async remove(key: string): Promise<void> {
      webStorage.removeItem(key);
    },
    async keys(): Promise<string[]> {
      return Object.keys(webStorage);
    },
  };
}

// ---------------------------------------------------------------------------
// Chrome backend
// ---------------------------------------------------------------------------

type ChromeArea = chrome.storage.StorageArea;

function areaGet<T>(area: ChromeArea, key: string): Promise<T | null> {
  return new Promise((resolve, reject) => {
    area.get(key, (record) => {
      void chrome.runtime.lastError;
      if (record === undefined || !(key in record)) {
        resolve(null);
        return;
      }
      resolve(record[key] as T);
    });
    void reject;
  });
}

/**
 * Chrome storage adapter. Values are stored as structured clones (no JSON
 * round-trip) exactly like chrome.storage expects; corruption of a single
 * entry cannot crash reads.
 */
export function createChromeStorageAdapter(area: ChromeArea): KvStorage {
  return {
    async get<T>(key: string): Promise<T | null> {
      return areaGet<T>(area, key);
    },
    async set<T>(key: string, value: T): Promise<void> {
      await areaSet(area, key, value);
    },
    async remove(key: string): Promise<void> {
      await new Promise<void>((resolve) => area.remove(key, () => resolve()));
    },
    async keys(): Promise<string[]> {
      return new Promise((resolve) => area.get(null, (record) => resolve(Object.keys(record))));
    },
  };
}

function areaSet<T>(area: ChromeArea, key: string, value: T): Promise<void> {
  return new Promise((resolve, reject) =>
    area.set({ [key]: value }, () => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    }),
  );
}

// ---------------------------------------------------------------------------
// Quota-safe wrapper (chrome only; web localStorage has its own SyncQuota)
// ---------------------------------------------------------------------------

function isQuotaError(error: unknown): boolean {
  return error instanceof Error && /quota/i.test(error.message);
}

/** Remove all cached article snapshots (stale by definition — re-extractable). */
export async function evictArticleCaches(adapter: KvStorage): Promise<number> {
  const keys = (await adapter.keys()).filter((key) => key.startsWith(STORAGE_KEYS.articlePrefix));
  for (const key of keys) await adapter.remove(key);
  return keys.length;
}

/** Wrap any adapter with the evict-and-retry-once quota policy. */
export function withQuotaGuard(adapter: KvStorage): KvStorage {
  return {
    ...adapter,
    async set<T>(key: string, value: T): Promise<void> {
      try {
        await adapter.set(key, value);
      } catch (error) {
        if (!isQuotaError(error)) throw error;
        await evictArticleCaches(adapter);
        try {
          await adapter.set(key, value);
        } catch (retryError) {
          throw new StorageQuotaError(retryError);
        }
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Environment detection + default singleton
// ---------------------------------------------------------------------------

export function isChromeExtensionEnvironment(): boolean {
  return (
    typeof chrome !== "undefined" &&
    Boolean(chrome.storage?.local) &&
    Boolean(chrome.runtime?.id)
  );
}

/** Extension → chrome.storage.local; web/preview/tests → localStorage. */
export function createDefaultAdapter(): KvStorage {
  if (isChromeExtensionEnvironment()) {
    return withQuotaGuard(createChromeStorageAdapter(chrome.storage.local));
  }
  return createWebStorageAdapter(window.localStorage);
}

let defaultAdapter: KvStorage | null = null;

export function getStorageAdapter(): KvStorage {
  if (!defaultAdapter) defaultAdapter = createDefaultAdapter();
  return defaultAdapter;
}

/** Tests / bootstrap can pin an explicit adapter. */
export function setStorageAdapter(adapter: KvStorage): void {
  defaultAdapter = adapter;
}

// ---------------------------------------------------------------------------
// Session-scoped adapter (FE-13 quiz cache — dies with the browser session)
// ---------------------------------------------------------------------------

let sessionAdapter: KvStorage | null = null;

/**
 * `chrome.storage.session` in the extension (the panel is a trusted context
 * and FE-10 already opened TRUSTED_AND_UNTRUSTED_CONTEXTS for content
 * scripts); `sessionStorage` fallback for web/preview/tests.
 */
export function getSessionStorageAdapter(): KvStorage {
  if (!sessionAdapter) {
    if (isChromeExtensionEnvironment() && chrome.storage?.session) {
      sessionAdapter = createChromeStorageAdapter(chrome.storage.session);
    } else {
      sessionAdapter = createWebStorageAdapter(window.sessionStorage);
    }
  }
  return sessionAdapter;
}

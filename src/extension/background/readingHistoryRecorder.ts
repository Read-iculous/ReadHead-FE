/**
 * FE-29 Reading History Recorder — background dwell aggregation.
 *
 * The content script measures visible dwell (`readingHistoryProbe.ts`) and
 * streams deltas over the FE-06 bus; THIS worker owns everything else:
 *
 *   - accumulates per `tabId` + `page_url` (in-memory bucket), persisting
 *     the partial dwell to `chrome.storage.session` after every tick so MV3
 *     worker termination never double-counts (the bucket is restored from
 *     the snapshot on the next tick after a restart);
 *   - fires ONE `POST /api/v1/reading/history` per page per browser session
 *     (contract A2.6: 201 recorded and 200 policy-skip are both silent
 *     success) when the page ends — SPA URL change, tab removal or the
 *     content flush signal — with the ACCUMULATED seconds, threshold-gated
 *     at ≥ 10s (backup-build semantics: honest totals, one post per visit);
 *   - gates: Privacy Mode ON or blacklisted domain → no request ever (the
 *     page is marked not-recordable for the session); no authenticated
 *     identity → the recorder stays idle (no stray 401s from a
 *     fire-and-forget path); offline at flush time → the record is DROPPED,
 *     never queued (ADR-07: reading history is not a synced entity).
 *   - kill-safety: the record is parked in a `chrome.storage.local` queue
 *     BEFORE the POST and removed after success — a worker terminated
 *     mid-POST leaves the record parked, and the next boot drains the queue
 *     before processing new events, bounding the loss to the single
 *     interrupted POST (knowledge/known-issues.md A10.3).
 *
 * ADR-02 stateless-worker discipline: all cross-turn state lives in
 * chrome.storage; module-level state is a resume cache only.
 */
import { api } from "@/shared/services/apiClient";
import { currentIdentity } from "@/shared/services/identity";
import { pageIdentityKey } from "@/shared/services/pageIdentity";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { isBlacklistedUrl } from "@/shared/services/domainBlacklist";
import type { ReadingDwellTickMessage } from "@/extension/content/readingHistoryProbe";

export const READING_HISTORY_MIN_SECONDS = 10;
/** 24h sanity cap on a single record (backup parity). */
export const READING_HISTORY_MAX_SECONDS = 86_400;
/** storage.session: per-tab partial dwell snapshot. */
export const READHIST_DWELL_PREFIX = "readhead_readhist_dwell.";
/** storage.session: page_urls already POSTed (or not-recordable) this session. */
export const READHIST_POSTED_KEY = "readhead_readhist_posted";
/** storage.local: records parked before POST, drained on boot (A10.3). */
export const READHIST_QUEUE_KEY = "readhead_readhist_queue";
/** FIFO cap so a pathological session cannot grow the posted set forever. */
export const POSTED_URL_CAP = 300;

export interface ReadingHistoryRecord {
  page_url: string;
  page_title: string | null;
  reading_time_seconds: number;
}

interface DwellBucket {
  url: string;
  title: string | null;
  seconds: number;
}

/** Minimal KV surface — chrome.storage.* in production, mocks in tests. */
export interface RecorderKv {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface ReadingHistoryDeps {
  /** The single fire-and-forget POST (201/200 both success). */
  post?: (record: ReadingHistoryRecord) => Promise<void>;
  isOnline?: () => boolean;
  /** FE-05 auth gate: no identity → no call, ever. */
  signedIn?: () => Promise<boolean>;
  /** Privacy Mode + blacklist for the RECORD's URL (fail-open). */
  loadRecordingGate?: (url: string) => Promise<{
    privacy: boolean;
    blocked: boolean;
    dwellOff?: boolean;
  }>;
  sessionKv?: RecorderKv;
  localKv?: RecorderKv;
}

function chromeSessionKv(): RecorderKv {
  return {
    async get<T>(key: string): Promise<T | undefined> {
      const bag = await chrome.storage.session.get(key);
      return bag[key] as T | undefined;
    },
    async set(key, value): Promise<void> {
      await chrome.storage.session.set({ [key]: value });
    },
    async remove(key): Promise<void> {
      await chrome.storage.session.remove(key);
    },
  };
}

function chromeLocalKv(): RecorderKv {
  return {
    async get<T>(key: string): Promise<T | undefined> {
      const bag = await chrome.storage.local.get(key);
      return bag[key] as T | undefined;
    },
    async set(key, value): Promise<void> {
      await chrome.storage.local.set({ [key]: value });
    },
    async remove(key): Promise<void> {
      await chrome.storage.local.remove(key);
    },
  };
}

async function defaultGate(url: string): Promise<{
  privacy: boolean;
  blocked: boolean;
  dwellOff?: boolean;
}> {
  try {
    const settings = await getStorageAdapter().get<{
      privacy_mode_enabled?: boolean;
      dwell_tracking_enabled?: boolean;
      blacklisted_domains?: string[];
    }>(STORAGE_KEYS.settings);
    if (!settings) {
      // F01-C10 (owner decision 2026-12-14): never-synced settings → the
      // blacklist state is unknown → fail CLOSED (record nothing).
      return { privacy: false, blocked: true, dwellOff: false };
    }
    return {
      privacy: settings.privacy_mode_enabled === true,
      blocked: isBlacklistedUrl(url, settings.blacklisted_domains ?? []),
      dwellOff: settings.dwell_tracking_enabled === false,
    };
  } catch {
    // F01-C10: storage error → fail closed (record nothing); BE re-skips (200).
    return { privacy: false, blocked: true, dwellOff: false };
  }
}

export class ReadingHistoryRecorder {
  private readonly post: (record: ReadingHistoryRecord) => Promise<void>;
  private readonly isOnline: () => boolean;
  private readonly signedIn: () => Promise<boolean>;
  private readonly loadRecordingGate: (url: string) => Promise<{
    privacy: boolean;
    blocked: boolean;
    dwellOff?: boolean;
  }>;
  private readonly sessionKv: RecorderKv;
  private readonly localKv: RecorderKv;

  /** Worker-memory accumulator; restored from the session snapshot. */
  private readonly buckets = new Map<number, DwellBucket>();
  private postedCache: Set<string> | null = null;
  private draining = false;

  constructor(deps: ReadingHistoryDeps = {}) {
    this.post =
      deps.post ??
      (async (record) => {
        await api("/reading/history", { method: "POST", json: { ...record } });
      });
    this.isOnline = deps.isOnline ?? (() => navigator.onLine);
    this.signedIn =
      deps.signedIn ??
      (async () => (await currentIdentity()) !== null);
    this.loadRecordingGate = deps.loadRecordingGate ?? defaultGate;
    this.sessionKv = deps.sessionKv ?? chromeSessionKv();
    this.localKv = deps.localKv ?? chromeLocalKv();
  }

  // -------------------------------------------------------------------------
  // Bus entry points
  // -------------------------------------------------------------------------

  /** A content-script dwell delta arrived. `flush` finalizes the page. */
  async handleTick(message: ReadingDwellTickMessage): Promise<void> {
    const { tabId } = message;
    // F11-C9: bucket + dedupe on page identity — a fragment delta (…#anchor)
    // continues the SAME page's dwell instead of splitting the record.
    const url = pageIdentityKey(message.url);
    if (!Number.isInteger(tabId) || tabId < 0) return;
    if (!/^https?:\/\//i.test(url)) return; // chrome:// etc. never recorded
    const delta = Math.floor(message.seconds);
    if (!Number.isInteger(delta) || delta < 0 || delta > 120) return;

    let bucket = this.buckets.get(tabId);
    if (bucket && bucket.url !== url) {
      // Page changed without an explicit flush — close the old page out.
      await this.finalize(tabId);
      bucket = undefined;
    }
    if (!bucket) {
      bucket = await this.restoreBucket(tabId, url);
      this.buckets.set(tabId, bucket);
    }
    if (message.title) bucket.title = message.title;
    bucket.seconds = Math.min(bucket.seconds + delta, READING_HISTORY_MAX_SECONDS);
    await this.persistBucket(tabId, bucket);

    if (message.flush) await this.finalize(tabId);
  }

  /** Tab closed (or navigated in the tracker): flush, then discard state. */
  async handleTabRemoved(tabId: number): Promise<void> {
    await this.finalize(tabId);
  }

  /** Full navigation / SPA URL change seen by the tabs observer. */
  async handleTabUrlChanged(tabId: number, rawUrl: string): Promise<void> {
    // F11-C9: fragment-only navigations must NOT close the page's bucket
    // (tabs.onUpdated fires for hash changes too) — compare on identity.
    const url = pageIdentityKey(rawUrl);
    const bucket = this.buckets.get(tabId);
    if (bucket && bucket.url !== url) await this.finalize(tabId);
  }

  // -------------------------------------------------------------------------
  // Boot retry queue (known-issues A10.3)
  // -------------------------------------------------------------------------

  /**
   * Re-POST records parked by a worker killed mid-POST. Runs once at worker
   * boot BEFORE new events are processed. Failure (offline / flake) drops
   * the record — losses stay bounded to the single interrupted POST.
   */
  async drainBootQueue(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      const parked = await this.readQueue();
      if (parked.length === 0) return;
      await this.localKv.set(READHIST_QUEUE_KEY, []);
      if (!this.isOnline() || !(await this.signedIn())) return; // drop
      for (const record of parked) {
        const posted = await this.readPosted();
        if (posted.has(record.page_url)) continue;
        try {
          await this.post(record);
          await this.markPosted(record.page_url);
        } catch {
          /* accepted loss */
        }
      }
    } catch {
      /* storage unavailable — never crash the worker */
    } finally {
      this.draining = false;
    }
  }

  // -------------------------------------------------------------------------
  // Finalize + POST
  // -------------------------------------------------------------------------

  /** End of page: one POST attempt if ≥ threshold, then state is discarded. */
  private async finalize(tabId: number): Promise<void> {
    const bucket = this.buckets.get(tabId);
    if (!bucket) {
      await this.sessionKv.remove(`${READHIST_DWELL_PREFIX}${tabId}`).catch(() => undefined);
      return;
    }
    this.buckets.delete(tabId);
    await this.sessionKv.remove(`${READHIST_DWELL_PREFIX}${tabId}`).catch(() => undefined);
    if (Math.floor(bucket.seconds) < READING_HISTORY_MIN_SECONDS) return; // under threshold
    await this.postOnce({
      page_url: bucket.url,
      page_title: bucket.title,
      reading_time_seconds: Math.min(Math.floor(bucket.seconds), READING_HISTORY_MAX_SECONDS),
    });
  }

  /**
   * The per-session once-guarded POST. Every gate failure leaves NO request
   * and NO retry — fire-and-forget discipline (AC).
   */
  private async postOnce(record: ReadingHistoryRecord): Promise<void> {
    try {
      const posted = await this.readPosted();
      if (posted.has(record.page_url)) return; // per-session dedupe

      const gate = await this.loadRecordingGate(record.page_url);
      if (gate.privacy || gate.blocked) {
        // Mirror the BE 200-skip semantics locally: mark the page
        // not-recordable for the session, never send anything.
        await this.markPosted(record.page_url);
        return;
      }
      // dwell_tracking_enabled=false: reading time is NOT recorded (F07-C3).
      // Unlike privacy this is an idle gate — re-enabling the toggle makes
      // the same page recordable again (content-side pauses accumulation,
      // so no dwell measured during the OFF window leaks through here).
      if (gate.dwellOff === true) return;
      if (!(await this.signedIn())) return; // idle — no stray 401s
      if (!this.isOnline()) return; // drop, never queue (ADR-07)

      // Park BEFORE the POST: a worker killed mid-flight leaves the record
      // queued for the next boot (loss bounded to the interrupted POST).
      const queue = await this.readQueue();
      queue.push(record);
      await this.localKv.set(READHIST_QUEUE_KEY, queue);
      try {
        await this.post(record);
        await this.markPosted(record.page_url);
      } finally {
        const remaining = (await this.readQueue()).filter(
          (item) => item.page_url !== record.page_url,
        );
        await this.localKv.set(READHIST_QUEUE_KEY, remaining);
      }
    } catch {
      /* any storage/POST failure is silent — no user-visible error (AC) */
    }
  }

  // -------------------------------------------------------------------------
  // storage.session helpers
  // -------------------------------------------------------------------------

  private async restoreBucket(tabId: number, url: string): Promise<DwellBucket> {
    try {
      const snapshot = await this.sessionKv.get<DwellBucket>(`${READHIST_DWELL_PREFIX}${tabId}`);
      // Only the SAME page's partial dwell resumes — a snapshot for another
      // URL is stale state from before a restart, never double-counted.
      if (snapshot && snapshot.url === url && typeof snapshot.seconds === "number") {
        return { url, title: snapshot.title ?? null, seconds: snapshot.seconds };
      }
    } catch {
      /* session storage unavailable — accumulate in memory only */
    }
    return { url, title: null, seconds: 0 };
  }

  private async persistBucket(tabId: number, bucket: DwellBucket): Promise<void> {
    try {
      await this.sessionKv.set(`${READHIST_DWELL_PREFIX}${tabId}`, {
        url: bucket.url,
        title: bucket.title,
        seconds: bucket.seconds,
      });
    } catch {
      /* MV3 session quota — worst case a worker restart under-counts */
    }
  }

  private async readPosted(): Promise<Set<string>> {
    if (this.postedCache) return this.postedCache;
    try {
      const list = await this.sessionKv.get<string[]>(READHIST_POSTED_KEY);
      this.postedCache = new Set(Array.isArray(list) ? list : []);
    } catch {
      this.postedCache = new Set();
    }
    return this.postedCache;
  }

  private async markPosted(url: string): Promise<void> {
    const posted = await this.readPosted();
    posted.add(url);
    // FIFO cap: the oldest URLs may be re-recorded after ~300 distinct pages
    // in one browser session — an acceptable, self-healing bound.
    while (posted.size > POSTED_URL_CAP) {
      const oldest = posted.values().next().value;
      if (oldest === undefined) break;
      posted.delete(oldest);
    }
    try {
      await this.sessionKv.set(READHIST_POSTED_KEY, [...posted]);
    } catch {
      /* next flush re-evaluates — BE dedupes same-URL anyway */
    }
  }

  private async readQueue(): Promise<ReadingHistoryRecord[]> {
    try {
      const queue = await this.localKv.get<ReadingHistoryRecord[]>(READHIST_QUEUE_KEY);
      return Array.isArray(queue) ? queue : [];
    } catch {
      return [];
    }
  }
}

// ---------------------------------------------------------------------------
// Production wiring
// ---------------------------------------------------------------------------

let recorder: ReadingHistoryRecorder | null = null;

/** Bus handler for `READING_DWELL_TICK` (registered by the lifecycle router). */
export function handleReadingDwellTick(message: ReadingDwellTickMessage): Promise<void> {
  recorder ??= new ReadingHistoryRecorder();
  return recorder.handleTick(message);
}

/**
 * Register the tab observers + drain the boot retry queue. Called once from
 * the background index at worker boot; the queue is drained before new
 * events are processed (A10.3).
 */
export function initReadingHistoryRecorder(): void {
  if (typeof chrome === "undefined") return;
  recorder ??= new ReadingHistoryRecorder();

  void recorder.drainBootQueue();

  chrome.tabs?.onRemoved?.addListener((tabId) => {
    void recorder?.handleTabRemoved(tabId);
  });
  chrome.tabs?.onUpdated?.addListener((tabId, changeInfo) => {
    if (changeInfo.url) void recorder?.handleTabUrlChanged(tabId, changeInfo.url);
  });
}

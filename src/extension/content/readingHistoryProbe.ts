/**
 * FE-29 Reading History Probe — content-side dwell measurement.
 *
 * Ported from the backup build's `content/readingTime.ts` into the FE-29
 * contract shape: the content script MEASURES accumulated visible dwell
 * (never calls the network) and forwards deltas to the background worker
 * over the FE-06 message bus (`READING_DWELL_TICK`). The background owns
 * accumulation, gating and the single fire-and-forget POST.
 *
 * Measurement rules (mirror the FE-10 inactivity guard + backup heuristics):
 *   - 1s local tick, per-tick elapsed capped at 2s (background throttle);
 *   - pauses when `document.hidden`, the FE-41/FE-16 gate is off, the reader
 *     has been inactive > 45s (`INACTIVITY_PAUSE_MS`, FE-10) or the page has
 *     no article-like prose (`article p, main p`);
 *   - a heartbeat (delta batch) is sent every `HEARTBEAT_INTERVAL_S` of new
 *     dwell; a `flush: true` tick is sent on pagehide / visibility→hidden /
 *     SPA URL change (final signal for that page);
 *   - top frames only — iframe frames never report (backup `frameId === 0`).
 *
 * All dependencies are injectable (doc/win/clock/scheduler/sender) so the
 * engine is testable without fake-timer conflicts (DwellTracker pattern).
 */
import { pageIdentityKey } from "@/shared/services/pageIdentity";
import { INACTIVITY_PAUSE_MS } from "./DwellTracker";
import { sendMessage } from "@/extension/background/messageBus";

/** Heartbeat granularity: one bus message per 5s of new dwell. */
export const HEARTBEAT_INTERVAL_S = 5;
/** Max dwell seconds one article can report (24h sanity cap). */
export const MAX_ARTICLE_SECONDS = 86_400;
/** Per-tick cap — a throttled background tab must not inject phantom time. */
export const MAX_TICK_DELTA_S = 2;

export interface ReadingDwellTickMessage {
  type: "READING_DWELL_TICK";
  tabId: number;
  url: string;
  title: string | null;
  seconds: number;
  flush: boolean;
}

export interface ReadingHistoryProbeOptions {
  /** FE-41 master + FE-16 domain gate, re-checked every tick. */
  active?: () => boolean;
  /** Bus send — default fire-and-forget chrome.runtime.sendMessage. */
  send?: (message: ReadingDwellTickMessage) => void;
  /** Tab id resolver — content scripts ask the worker once (FE-06). */
  resolveTabId?: () => Promise<number>;
  doc?: Document;
  win?: Window;
  now?: () => number;
  /** Default: setInterval(…, 1000). Tests inject a manual pump. */
  schedule?: (tick: () => void, intervalMs: number) => () => void;
}

export class ReadingHistoryProbe {
  private readonly doc: Document;
  private readonly win: Window;
  private readonly active: () => boolean;
  private readonly send: (message: ReadingDwellTickMessage) => void;
  private readonly resolveTabId: () => Promise<number>;
  private readonly now: () => number;
  private readonly schedule: (tick: () => void, intervalMs: number) => () => void;

  private cancelInterval: (() => void) | null = null;
  private readonly eventCleanup: Array<() => void> = [];
  private stopped = false;

  /** Dwell accumulated since the last heartbeat (seconds, fractional). */
  private pendingSeconds = 0;
  private lastActivityAt: number;
  private lastTickAt: number;
  private trackedUrl: string;
  private tabId: number | null = null;

  constructor(options: ReadingHistoryProbeOptions = {}) {
    this.doc = options.doc ?? document;
    this.win = options.win ?? window;
    this.active = options.active ?? (() => true);
    this.resolveTabId = options.resolveTabId ?? (async () => -1);
    this.now = options.now ?? Date.now;
    // F11-C9: identity-keyed tracking — a fragment anchor change does not
    // close out the page (no flush, no duplicate history record).
    this.trackedUrl = pageIdentityKey(this.win.location.href);
    this.lastActivityAt = this.now();
    this.lastTickAt = this.now();
    this.schedule =
      options.schedule ??
      ((tick, intervalMs) => {
        const id = setInterval(tick, intervalMs);
        return () => clearInterval(id);
      });
    this.send =
      options.send ??
      ((message) => {
        // Fire-and-forget — but on the GUARDED bus (F03-C1, §10.1): this 1s
        // tick is the old generation's heartbeat, so when an extension
        // reload/update kills the context, THIS call is what discovers it
        // and mounts the "reload this page" banner. A lost reading record
        // remains an accepted loss; the banner is not.
        void sendMessage(message).catch(() => undefined);
      });
  }

  /** Diagnostic view of the unreported dwell (integer seconds) — tests. */
  get pendingWholeSeconds(): number {
    return Math.floor(this.pendingSeconds);
  }

  /** Attach activity listeners + the 1s measurement tick. */
  start(): void {
    if (this.stopped) return;
    if (this.win.top !== this.win) return; // top frames only (backup rule)

    const register = (target: EventTarget, type: string): void => {
      target.addEventListener(type, this.noteActivity, { passive: true, capture: true });
      this.eventCleanup.push(() =>
        target.removeEventListener(type, this.noteActivity, { capture: true }),
      );
    };
    register(this.doc, "scroll");
    register(this.doc, "pointerdown");
    register(this.doc, "pointermove");
    register(this.doc, "keydown");
    register(this.doc, "focus");

    this.doc.addEventListener("visibilitychange", this.onVisibilityChange);
    this.eventCleanup.push(() =>
      this.doc.removeEventListener("visibilitychange", this.onVisibilityChange),
    );
    this.win.addEventListener("pagehide", this.onPageHide);
    this.eventCleanup.push(() => this.win.removeEventListener("pagehide", this.onPageHide));

    void this.resolveTabId().then((tabId) => {
      this.tabId = tabId;
    });

    this.cancelInterval = this.schedule(() => this.tick(), 1000);
  }

  /** Full teardown — no zombie timers or listeners. */
  stop(): void {
    this.stopped = true;
    this.cancelInterval?.();
    this.cancelInterval = null;
    for (const cleanup of this.eventCleanup) cleanup();
    this.eventCleanup.length = 0;
  }

  private readonly noteActivity = (): void => {
    if (this.doc.hidden) return;
    this.lastActivityAt = this.now();
  };

  private readonly onVisibilityChange = (): void => {
    // Leaving the page (tab switch / window minimize) ends this visit's
    // measurable window — hand the pending dwell to the background now.
    if (this.doc.hidden) this.flushPending(true);
  };

  private readonly onPageHide = (): void => {
    this.flushPending(true);
  };

  /** One measurement second. */
  private tick(): void {
    const nowMs = this.now();
    const elapsedS = Math.min((nowMs - this.lastTickAt) / 1000, MAX_TICK_DELTA_S);
    this.lastTickAt = nowMs;

    // SPA navigation: close out the OLD page before tracking the new one.
    // F11-C9: compared on page identity — fragment-only changes are the same
    // page and must NOT split the reading record.
    const urlKey = pageIdentityKey(this.win.location.href);
    if (urlKey !== this.trackedUrl) {
      this.flushPending(true, this.trackedUrl);
      this.trackedUrl = urlKey;
      this.lastActivityAt = nowMs;
    }

    const readable =
      this.active() &&
      !this.doc.hidden &&
      nowMs - this.lastActivityAt < INACTIVITY_PAUSE_MS &&
      this.hasArticleProse();
    if (readable) {
      this.pendingSeconds = Math.min(this.pendingSeconds + elapsedS, MAX_ARTICLE_SECONDS);
      if (Math.floor(this.pendingSeconds) >= HEARTBEAT_INTERVAL_S) this.heartbeat();
    }
  }

  private hasArticleProse(): boolean {
    // Backup heuristic: an article-like page hosts prose paragraphs; the
    // BE history model is article-oriented, so chrome://-style or empty
    // pages never report.
    return this.doc.querySelector("article p, main p") !== null;
  }

  /** Batch the pending dwell into a non-flush heartbeat. */
  private heartbeat(): void {
    const seconds = Math.floor(this.pendingSeconds);
    if (seconds <= 0) return;
    this.pendingSeconds -= seconds;
    this.emit(seconds, false);
  }

  /** Hand ALL pending dwell to the background as the page's final signal. */
  private flushPending(flush: boolean, url: string = this.trackedUrl): void {
    const seconds = Math.floor(this.pendingSeconds);
    this.pendingSeconds = 0;
    // Always emit on flush — even 0s pending — so the background finalizes
    // (posts) the page's already-heartbeated dwell exactly once.
    if (flush || seconds > 0) this.emit(seconds, flush, url);
  }

  private emit(seconds: number, flush: boolean, url: string = this.trackedUrl): void {
    if (this.tabId === null || this.tabId < 0) return; // unresolved tab — drop
    this.send({
      type: "READING_DWELL_TICK",
      tabId: this.tabId,
      url,
      title: this.doc.title ? this.doc.title.slice(0, 500) : null,
      seconds,
      flush,
    });
  }
}

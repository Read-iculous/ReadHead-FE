/**
 * Dwell time tracker (FE-10) — local-first paragraph pacing monitor.
 *
 * ADR-06: every heuristic runs on the client; nothing is emitted until a
 * hint actually fires (and even then only one POST to
 * /ai/proactive-suggest). The tracker watches the currently-read paragraph
 * (≥ 25 words or ≥ 150 chars, FE-10 content filter), accumulates dwell
 * seconds, and pauses the moment real attention is gone:
 *
 *   - zero user activity (scroll/pointer/keys) for > 45s  → timer pauses
 *   - document.hidden                                      → timer pauses
 *   - offline / unauthenticated / toggles off (wiring gate) → no scheduling
 *
 * Dismissal fatigue (5-min domain cooldown + the next 3 consecutive
 * paragraphs suppressed) persists in chrome.storage.session — it survives
 * MV3 worker termination and panel closes but dies with the browser
 * session, exactly per spec. Per-paragraph gap is 90s and the session cap
 * is 3 hints per article (extension-surfaces.md §3.5).
 *
 * Timing dependencies are injectable (clock + scheduler + persistence) so
 * the whole engine is testable without fake-timer/RTL conflicts.
 */
import type { ProactiveSensitivity } from "@/shared/types/proactive";

export const INACTIVITY_PAUSE_MS = 45_000;
export const MIN_WORDS = 25;
export const MIN_CHARS = 150;
/** Cooldown after a dismissal — 5 minutes (FE-10 AC). */
export const DISMISS_COOLDOWN_MS = 5 * 60_000;
/** Gap between hints on consecutive paragraphs (surfaces §3.5). */
export const PARAGRAPH_GAP_MS = 90_000;
/** Max hints per article per reading session (surfaces §3.5). */
export const MAX_HINTS_PER_SESSION = 3;
/** Suppressed paragraphs after a dismissal (FE-10 AC). */
export const PARAGRAPHS_SUPPRESSED_AFTER_DISMISS = 3;

/** Threshold by BE sensitivity (contract §7): 45/25/15s. */
export function dwellThresholdFor(sensitivity: string | undefined): number {
  if (sensitivity === "medium") return 25;
  if (sensitivity === "high") return 15;
  return 45; // low + unknown → conservative default
}

export interface DismissalState {
  /** Epoch ms until which NO hints may fire (domain cooldown). */
  cooldownUntil: number;
  /** How many consecutive NEW paragraphs stay suppressed. */
  suppressRemaining: number;
  /** Hints fired for the current article (URL) in this session. */
  hintsUsed: number;
  /** Article URL the counter belongs to — SPA navigation resets it. */
  pageUrl: string;
}

export interface DwellPersistence {
  get(): Promise<DismissalState | null>;
  set(state: DismissalState): Promise<void>;
}

export interface DwellTick {
  paragraph: string;
  dwellSeconds: number;
  element: HTMLElement | null;
}

export interface DwellTrackerOptions {
  /** 45 / 25 / 15 per proactive_sensitivity (BE-35). */
  sensitivity?: ProactiveSensitivity | string | undefined;
  doc?: Document;
  win?: Window;
  onHint?: (tick: DwellTick) => void;
  persistence?: DwellPersistence | null;
  /** Master gate (auth + settings + online + domain) re-checked each tick. */
  gate?: () => boolean;
  now?: () => number;
  /** Default: setInterval(…, 1000). Tests inject a manual pump. */
  schedule?: (tick: () => void, intervalMs: number) => () => void;
}

export class DwellTracker {
  private readonly doc: Document;
  private readonly onHint: (tick: DwellTick) => void;
  private readonly persistence: DwellPersistence | null;
  private readonly gate: () => boolean;
  private readonly now: () => number;
  private readonly schedule: (tick: () => void, intervalMs: number) => () => void;
  private readonly sensitivity: string | undefined;

  private cancelInterval: (() => void) | null = null;
  private readonly eventCleanup: Array<() => void> = [];
  private stopped = false;

  /** Dwell accumulator for the active paragraph (seconds). */
  private dwellSeconds = 0;
  private activeParagraph: { text: string; element: HTMLElement | null } | null = null;
  private state: DismissalState = {
    cooldownUntil: 0,
    suppressRemaining: 0,
    hintsUsed: 0,
    pageUrl: "",
  };
  /** Paragraphs that already fired this gap — prevents re-fire spam. */
  private lastHintedParagraph: string | null = null;
  private lastHintAt = 0;
  private loaded = false;

  constructor(options: DwellTrackerOptions = {}) {
    this.doc = options.doc ?? document;
    this.onHint = options.onHint ?? (() => undefined);
    this.persistence = options.persistence ?? null;
    this.gate = options.gate ?? (() => true);
    this.now = options.now ?? Date.now;
    this.schedule =
      options.schedule ??
      ((tick, intervalMs) => {
        const id = setInterval(tick, intervalMs);
        return () => clearInterval(id);
      });
    this.sensitivity = options.sensitivity;
  }

  /** Diagnostic view of the dwell accumulator (seconds) — tests/DevTools. */
  get currentDwellSeconds(): number {
    return this.dwellSeconds;
  }

  /**
   * Hot-swap snapshot: the reading state a replacement tracker must inherit
   * when the wiring recreates it (sensitivity change) — without this, the
   * fresh instance starts paragraph-less until the IntersectionObserver
   * happens to fire again (never, on a static page).
   */
  get snapshot(): { text: string; element: HTMLElement | null } | null {
    return this.activeParagraph
      ? { text: this.activeParagraph.text, element: this.activeParagraph.element }
      : null;
  }

  /** Attach activity listeners + the 1s tick; loads persisted state first. */
  start(pageUrl: string): void {    if (this.stopped) return;
    this.state.pageUrl = pageUrl;
    void this.loadState();

    const register = (
      target: EventTarget,
      type: string,
      handler: EventListener,
    ): void => {
      target.addEventListener(type, handler, { passive: true, capture: true });
      this.eventCleanup.push(() =>
        target.removeEventListener(type, handler, { capture: true }),
      );
    };

    const noteActivity = (): void => {
      if (this.doc.hidden) return;
      // Returning from a real absence (> 45s): the paragraph is read from
      // scratch again — a stale dwell accumulator must never fire instantly.
      if (this.now() - this.lastActivityAt > INACTIVITY_PAUSE_MS) {
        this.dwellSeconds = 0;
      }
      this.lastActivityAt = this.now();
    };
    this.lastActivityAt = this.now();
    register(this.doc, "scroll", noteActivity);
    register(this.doc, "pointerdown", noteActivity);
    register(this.doc, "pointermove", noteActivity);
    register(this.doc, "keydown", noteActivity);

    this.cancelInterval = this.schedule(() => this.tick(), 1000);
  }

  /** Full teardown — toggle-off path; no zombie timers or listeners. */
  stop(): void {
    this.stopped = true;
    this.cancelInterval?.();
    this.cancelInterval = null;
    for (const cleanup of this.eventCleanup) cleanup();
    this.eventCleanup.length = 0;
  }

  /** The reader moved to another paragraph (from IntersectionObserver wiring). */
  setActiveParagraph(text: string, element: HTMLElement | null): void {
    const normalized = text.trim();
    if (this.activeParagraph?.text === normalized) return;
    const previous = this.activeParagraph;
    this.activeParagraph = { text: normalized, element };
    // New paragraph → fresh pacing (dwell is per-paragraph, never global).
    this.dwellSeconds = 0;

    // Fatigue counting: LEAVING a suppressed paragraph consumes one slot.
    // (Leaving the just-hinted paragraph does not — the 3 suppressed
    // paragraphs are the ones AFTER the dismissal, counted when the reader
    // moves past them.)
    if (
      previous &&
      previous.text !== this.lastHintedParagraph &&
      this.state.suppressRemaining > 0 &&
      this.isContentParagraph(normalized)
    ) {
      this.consumeSuppression();
    }
  }

  /** SPA navigation: same session, new article → reset the hints cap. */
  resetForNavigation(pageUrl: string): void {
    if (this.state.pageUrl !== pageUrl) {
      this.state = { ...this.state, hintsUsed: 0, pageUrl };
      void this.persist();
    }
    this.dwellSeconds = 0;
    this.activeParagraph = null;
    this.lastHintedParagraph = null;
  }

  /** User dismissed the chip — 5-min cooldown + suppress 3 paragraphs. */
  noteDismissed(): void {
    this.state = {
      ...this.state,
      cooldownUntil: this.now() + DISMISS_COOLDOWN_MS,
      suppressRemaining: PARAGRAPHS_SUPPRESSED_AFTER_DISMISS,
    };
    void this.persist();
  }

  /** Direct injection point for tests and exotic wiring. */
  tick(): void {
    if (this.stopped) return;
    if (!this.loaded) return; // persisted state not ready yet
    if (this.doc.hidden) return; // AC: hidden tab pauses immediately
    if (this.now() - this.lastActivityAt > INACTIVITY_PAUSE_MS) return; // AC
    if (!this.gate()) return;

    const paragraph = this.activeParagraph;
    if (!paragraph || !this.isContentParagraph(paragraph.text)) {
      this.dwellSeconds = 0;
      return;
    }

    // Dwell ALWAYS accumulates while attention is on the paragraph —
    // cooldown/suppression/gap only gate the FIRE, never the measurement.
    this.dwellSeconds += 1;

    if (paragraph.text === this.lastHintedParagraph) return; // one hint each
    if (this.now() < this.state.cooldownUntil) return; // 5-min domain cooldown
    if (this.state.suppressRemaining > 0) return; // fatigue suppression
    if (this.state.hintsUsed >= MAX_HINTS_PER_SESSION) return; // session cap
    if (this.now() - this.lastHintAt < PARAGRAPH_GAP_MS) return; // 90s gap
    if (this.dwellSeconds < dwellThresholdFor(this.sensitivity)) return;

    // Fire: mark everything so the hint never double-sends.
    this.lastHintedParagraph = paragraph.text;
    this.lastHintAt = this.now();
    this.state = { ...this.state, hintsUsed: this.state.hintsUsed + 1 };
    void this.persist();
    this.onHint({
      paragraph: paragraph.text,
      dwellSeconds: this.dwellSeconds,
      element: paragraph.element,
    });
  }

  /**
   * Content filter (FE-10): only substantial prose paragraphs — headers,
   * footers, sidebars and one-liners are ignored.
   */
  private isContentParagraph(text: string): boolean {
    const words = text.trim().split(/\s+/).filter(Boolean).length;
    return words >= MIN_WORDS || text.length >= MIN_CHARS;
  }

  /**
   * A hint fired for paragraph A and the user scrolled to B without
   * dismissing → the fatigue suppression should count B as one of the 3
   * suppressed paragraphs only on dismissal; on natural movement the 90s
   * gap already throttles. Called by the wiring when the active paragraph
   * changes right after a hint.
   */
  consumeSuppression(): void {
    if (this.state.suppressRemaining > 0) {
      this.state = {
        ...this.state,
        suppressRemaining: this.state.suppressRemaining - 1,
      };
      void this.persist();
    }
  }

  private lastActivityAt = 0;

  private async loadState(): Promise<void> {
    try {
      const persisted = (await this.persistence?.get()) ?? null;
      if (persisted && persisted.pageUrl === this.state.pageUrl) {
        this.state = persisted;
      }
    } catch {
      // storage.session unavailable (access level not granted yet) — the
      // in-memory defaults still keep the tracker functional this session.
    } finally {
      this.loaded = true;
    }
  }

  private async persist(): Promise<void> {
    try {
      await this.persistence?.set(this.state);
    } catch {
      // Same as loadState: persistence is best-effort, never fatal.
    }
  }
}

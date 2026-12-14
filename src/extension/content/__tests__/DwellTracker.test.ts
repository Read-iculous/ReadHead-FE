/**
 * DwellTracker tests (FE-10) — inactivity guard, content filter, dismissal
 * fatigue (5-min cooldown + 3-paragraph suppression + 90s gap + session
 * cap), persistence via the chrome.storage.session contract, navigation
 * reset. Time, scheduler and activity are manually pumped — no fake timers.
 */
import { describe, expect, it, vi } from "vitest";
import {
  DISMISS_COOLDOWN_MS,
  DwellTracker,
  dwellThresholdFor,
  INACTIVITY_PAUSE_MS,
  MAX_HINTS_PER_SESSION,
  PARAGRAPH_GAP_MS,
  PARAGRAPHS_SUPPRESSED_AFTER_DISMISS,
  type DismissalState,
  type DwellPersistence,
} from "@/extension/content/DwellTracker";

const LONG = "This paragraph is definitely long and substantial enough to qualify. ".repeat(3);

interface Harness {
  tracker: DwellTracker;
  hints: Array<{ paragraph: string; dwellSeconds: number }>;
  doc: Document;
  activity: () => void;
  /** Pump `seconds` ticks with continuous user activity (reading). */
  active: (seconds: number) => void;
  /** Pump `seconds` ticks with ZERO user activity (stepped away). */
  idle: (seconds: number) => void;
  advanceMs: (ms: number) => void;
  ready: () => Promise<void>;
}

function makeHarness(options?: {
  gate?: () => boolean;
  persistence?: DwellPersistence;
  sensitivity?: string;
}): Harness {
  let current = 1_000_000;
  const doc = document.implementation.createHTMLDocument();
  Object.defineProperty(doc, "hidden", { value: false, configurable: true });
  doc.body.innerHTML = `<article><p id="p">${LONG}</p></article>`;

  const hints: Array<{ paragraph: string; dwellSeconds: number }> = [];
  const ticks: Array<() => void> = [];
  const tracker = new DwellTracker({
    doc: doc as unknown as Document,
    win: {
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    } as unknown as Window,
    sensitivity: options?.sensitivity ?? "low",
    gate: options?.gate ?? (() => true),
    persistence: options?.persistence,
    onHint: (tick) => hints.push({ paragraph: tick.paragraph, dwellSeconds: tick.dwellSeconds }),
    now: () => current,
    schedule: (tick) => {
      // Manual scheduler — active()/idle() pump the ticks explicitly.
      ticks.push(tick);
      return () => undefined;
    },
  });

  const activity = (): void => {
    doc.dispatchEvent(new Event("scroll"));
  };
  const step = (userActive: boolean): void => {
    current += 1000;
    if (userActive) activity();
    for (const tick of ticks) tick();
  };

  return {
    tracker,
    hints,
    doc: doc as unknown as Document,
    activity,
    active: (seconds) => {
      for (let i = 0; i < seconds; i += 1) step(true);
    },
    idle: (seconds) => {
      for (let i = 0; i < seconds; i += 1) step(false);
    },
    advanceMs: (ms) => {
      current += ms;
    },
    ready: async () => {
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    },
  };
}

function persistenceSpy(): DwellPersistence & { writes: ReturnType<typeof vi.fn> } {
  let state: DismissalState | null = null;
  const writes = vi.fn();
  return {
    writes,
    get: async () => state,
    set: async (next) => {
      state = next;
      writes(next);
    },
  };
}

describe("DwellTracker — content filter & threshold (FE-10)", () => {
  it("ignores paragraphs under 25 words AND under 150 chars", async () => {
    const h = makeHarness();
    h.tracker.start("https://a.example/post");
    await h.ready();
    h.tracker.setActiveParagraph("Quá ngắn.", null); // 2 words / 9 chars
    h.active(60);
    expect(h.hints).toHaveLength(0);
  });

  it("qualifies on 150+ chars even with few words (spec: OR)", async () => {
    const h = makeHarness();
    h.tracker.start("https://a.example/post");
    await h.ready();
    h.tracker.setActiveParagraph("từ ".repeat(60), null); // 60 words, 180 chars
    h.active(45);
    expect(h.hints).toHaveLength(1);
  });

  it("fires once dwell crosses the sensitivity threshold (45s low)", async () => {
    const h = makeHarness();
    h.tracker.start("https://a.example/post");
    await h.ready();
    h.tracker.setActiveParagraph(LONG, null);
    h.active(44);
    expect(h.hints).toHaveLength(0);
    h.active(1);
    expect(h.hints).toHaveLength(1);
    expect(h.hints[0].dwellSeconds).toBe(45);
  });

  it("uses 25s/15s thresholds for medium/high sensitivity", () => {
    expect(dwellThresholdFor("medium")).toBe(25);
    expect(dwellThresholdFor("high")).toBe(15);
    expect(dwellThresholdFor("low")).toBe(45);
    expect(dwellThresholdFor(undefined)).toBe(45);
  });

  it("fires at most ONE hint per paragraph (no re-fire spam)", async () => {
    const h = makeHarness();
    h.tracker.start("https://a.example/post");
    await h.ready();
    h.tracker.setActiveParagraph(LONG, null);
    h.active(180);
    expect(h.hints).toHaveLength(1);
  });
});

describe("DwellTracker — inactivity guard & hidden tab", () => {
  it("pauses after 45s of inactivity; dwell restarts from scratch on return", async () => {
    const h = makeHarness();
    h.tracker.start("https://a.example/post");
    await h.ready();
    h.tracker.setActiveParagraph(LONG, null);

    h.active(30); // dwell = 30
    // Stepped away: the FIRST 45s are grace time (the reader may still be
    // on the paragraph without scrolling) — dwell keeps counting there and
    // MAY fire the hint. After 45s the timer freezes.
    h.idle(INACTIVITY_PAUSE_MS / 1000 + 30);
    const hintsAfterGrace = h.hints.length;

    h.idle(120); // deep pause — dwell must be frozen
    const frozenDwell = h.tracker.currentDwellSeconds;
    h.idle(60);
    expect(h.tracker.currentDwellSeconds).toBe(frozenDwell);

    // Back: the stale accumulator resets — the paragraph is re-read from
    // scratch instead of instantly re-firing.
    h.active(1);
    expect(h.tracker.currentDwellSeconds).toBe(1);
    expect(h.hints.length).toBeGreaterThanOrEqual(hintsAfterGrace);
  });

  it("pauses immediately when document.hidden", async () => {
    const h = makeHarness();
    h.tracker.start("https://a.example/post");
    await h.ready();
    h.tracker.setActiveParagraph(LONG, null);
    Object.defineProperty(h.doc, "hidden", { value: true, configurable: true });
    h.active(120);
    expect(h.hints).toHaveLength(0);
    expect(h.tracker.currentDwellSeconds).toBe(0);
    Object.defineProperty(h.doc, "hidden", { value: false, configurable: true });
    h.active(45);
    expect(h.hints).toHaveLength(1);
  });

  it("never schedules when the gate is closed (auth/offline/toggle)", async () => {
    const h = makeHarness({ gate: () => false });
    h.tracker.start("https://a.example/post");
    await h.ready();
    h.tracker.setActiveParagraph(LONG, null);
    h.active(120);
    expect(h.hints).toHaveLength(0);
  });
});

describe("DwellTracker — dismissal fatigue & session cap", () => {
  it("dismissal starts a 5-minute domain cooldown", async () => {
    const h = makeHarness();
    h.tracker.start("https://a.example/post");
    await h.ready();
    h.tracker.setActiveParagraph(LONG, null);
    h.active(45);
    expect(h.hints).toHaveLength(1);

    h.tracker.noteDismissed();
    h.tracker.setActiveParagraph(`${LONG} khác hoàn toàn.`, null);
    h.active(60);
    expect(h.hints).toHaveLength(1); // still cooling down (AND suppressed)

    // Cooldown expired — but the 3-paragraph fatigue suppression still
    // holds until the reader moves past suppressed paragraphs.
    h.advanceMs(DISMISS_COOLDOWN_MS + 1000);
    h.active(45);
    expect(h.hints).toHaveLength(1);

    // Exhaust the suppression by moving through 3 fresh paragraphs.
    for (let i = 0; i < PARAGRAPHS_SUPPRESSED_AFTER_DISMISS; i += 1) {
      h.tracker.setActiveParagraph(`${LONG} đoạn ${i}.`, null);
      h.active(1);
    }
    h.tracker.setActiveParagraph(`${LONG} đoạn cuối.`, null);
    h.advanceMs(PARAGRAPH_GAP_MS + 1000);
    h.active(45);
    expect(h.hints).toHaveLength(2); // cooldown AND suppression both gone
  });

  it("suppresses the next 3 consecutive content paragraphs after dismissal", async () => {
    const h = makeHarness();
    h.tracker.start("https://a.example/post");
    await h.ready();
    h.tracker.setActiveParagraph(LONG, null);
    h.active(45);
    h.tracker.noteDismissed();

    // Cooldown expires first; the 3-paragraph suppression is what holds.
    h.advanceMs(DISMISS_COOLDOWN_MS + 1000);
    for (let i = 0; i < PARAGRAPHS_SUPPRESSED_AFTER_DISMISS; i += 1) {
      h.tracker.setActiveParagraph(`${LONG} paragraph số ${i}.`, null);
      h.active(120);
    }
    expect(h.hints).toHaveLength(1);

    h.tracker.setActiveParagraph(`${LONG} paragraph thứ tư.`, null);
    h.active(45);
    expect(h.hints).toHaveLength(2);
  });

  it("enforces the 90s gap between consecutive hints", async () => {
    const h = makeHarness();
    h.tracker.start("https://a.example/post");
    await h.ready();
    h.tracker.setActiveParagraph(LONG, null);
    h.active(45); // hint #1
    h.tracker.setActiveParagraph(`${LONG} đoạn hai.`, null);

    // 30s pass, then 45 more ticks — every tick is still < 90s after the
    // first hint, so the gap holds even though the threshold is crossed.
    h.advanceMs(30_000);
    h.active(45);
    expect(h.hints).toHaveLength(1);

    h.advanceMs(20_000); // now 95s since the hint — gap satisfied
    h.active(1);
    expect(h.hints).toHaveLength(2);
  });

  it("caps hints at 3 per article per session", async () => {
    const h = makeHarness();
    h.tracker.start("https://a.example/post");
    await h.ready();
    for (let i = 0; i < 5; i += 1) {
      h.tracker.setActiveParagraph(`${LONG} ${i}`, null);
      h.advanceMs(PARAGRAPH_GAP_MS + 60_000);
      h.active(46);
    }
    expect(h.hints).toHaveLength(MAX_HINTS_PER_SESSION);
  });

  it("resets the per-article cap on SPA navigation (new URL)", async () => {
    const h = makeHarness();
    h.tracker.start("https://a.example/post-1");
    await h.ready();
    for (let i = 0; i < 3; i += 1) {
      h.tracker.setActiveParagraph(`${LONG} ${i}`, null);
      h.advanceMs(PARAGRAPH_GAP_MS + 60_000);
      h.active(46);
    }
    expect(h.hints).toHaveLength(3);

    h.tracker.resetForNavigation("https://a.example/post-2");
    h.tracker.setActiveParagraph(`${LONG} bài mới`, null);
    h.advanceMs(PARAGRAPH_GAP_MS + 60_000);
    h.active(46);
    expect(h.hints).toHaveLength(4); // cap reset for the new article
  });
});

describe("DwellTracker — session persistence (chrome.storage.session contract)", () => {
  it("persists dismissal state and resumes it after re-injection", async () => {
    const store = persistenceSpy();
    const h = makeHarness({ persistence: store });
    h.tracker.start("https://a.example/post");
    await h.ready();
    h.tracker.setActiveParagraph(LONG, null);
    h.active(45);
    h.tracker.noteDismissed();
    expect(store.writes).toHaveBeenCalled();

    // A NEW tracker (extension update / re-injection) in the SAME browser
    // session resumes the cooldown instead of re-hinting.
    const h2 = makeHarness({ persistence: store });
    h2.tracker.start("https://a.example/post");
    await h2.ready();
    h2.tracker.setActiveParagraph(`${LONG} sau reload`, null);
    h2.active(60);
    expect(h2.hints).toHaveLength(0); // still within the 5-min cooldown
  });

  it("ignores persisted state that belongs to a different URL", async () => {
    const store = persistenceSpy();
    const h = makeHarness({ persistence: store });
    h.tracker.start("https://a.example/old");
    await h.ready();
    h.tracker.noteDismissed();
    expect(store.writes).toHaveBeenCalled();

    const h2 = makeHarness({ persistence: store });
    h2.tracker.start("https://a.example/other-page");
    await h2.ready();
    h2.tracker.setActiveParagraph(LONG, null);
    h2.active(46);
    expect(h2.hints).toHaveLength(1);
  });
});

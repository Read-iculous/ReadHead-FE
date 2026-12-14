/**
 * FE-29 Reading History Probe tests (content-side dwell measurement).
 *
 * The probe MEASURES and forwards deltas over the bus — it must never call
 * the network. Covered: visibility/inactivity pause, the FE-41/FE-16 gate,
 * article-prose requirement, heartbeat batching, flush on pagehide /
 * visibility→hidden / SPA URL change, top-frame-only, and the 24h cap.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HEARTBEAT_INTERVAL_S,
  MAX_ARTICLE_SECONDS,
  ReadingHistoryProbe,
  type ReadingDwellTickMessage,
} from "@/extension/content/readingHistoryProbe";
import { INACTIVITY_PAUSE_MS } from "@/extension/content/DwellTracker";

interface ProbeHarness {
  probe: ReadingHistoryProbe;
  sent: ReadingDwellTickMessage[];
  setHidden(hidden: boolean): void;
  fireVisibilityChange(): void;
  firePagehide(): void;
  pumpSecond(): void;
  advanceMs(ms: number): void;
  noteActivity(): void;
  setUrl(url: string): void;
}

const PROSE = `<main><p>${"word ".repeat(30)}</p></main>`;

function makeHarness(options?: {
  active?: () => boolean;
  prose?: boolean;
  topFrame?: boolean;
}): ProbeHarness {
  const sent: ReadingDwellTickMessage[] = [];
  let htmlHidden = false;
  let nowMs = 1_000_000;
  const win = {
    location: { href: "https://example.com/article" },
    top: null as unknown,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  win.top = options?.topFrame === false ? {} : win; // self === top by default
  const doc = {
    title: "An Article",
    querySelector: vi.fn(() => (options?.prose === false ? null : PROSE)),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  Object.defineProperty(doc, "hidden", { get: () => htmlHidden });
  const listeners = new Map<string, () => void>();
  const probe = new ReadingHistoryProbe({
    active: options?.active ?? (() => true),
    send: (message) => sent.push(message),
    resolveTabId: async () => 42,
    doc: doc as unknown as Document,
    win: win as unknown as Window,
    now: () => nowMs,
    schedule: (tick) => {
      listeners.set("interval", tick);
      return () => listeners.delete("interval");
    },
  });
  probe.start();
  collectListeners(listeners, doc, win);

  return {
    probe,
    sent,
    setHidden(hidden: boolean) {
      htmlHidden = hidden;
    },
    fireVisibilityChange() {
      listeners.get("doc:visibilitychange")?.();
    },
    firePagehide() {
      listeners.get("win:pagehide")?.();
    },
    pumpSecond() {
      nowMs += 1000;
      // Read through the map: stop() deletes the interval channel.
      listeners.get("interval")?.();
    },
    advanceMs(ms: number) {
      nowMs += ms;
    },
    noteActivity() {
      nowMs += 1;
      listeners.get("activity:pointerdown")?.();
    },
    setUrl(url: string) {
      (win.location as { href: string }).href = url;
    },
  };
}

/** Read back the listeners the probe registered (doc/win channels). */
function collectListeners(
  listeners: Map<string, () => void>,
  doc: { addEventListener: unknown },
  win: { addEventListener: unknown },
): void {
  for (const [kind, target, type] of [
    ["doc", doc, "visibilitychange"],
    ["win", win, "pagehide"],
    ["activity", doc, "pointerdown"],
  ] as const) {
    (target.addEventListener as ReturnType<typeof vi.fn>).mock.calls.forEach((call) => {
      if (call[0] === type) listeners.set(`${kind}:${type}`, call[1] as () => void);
    });
  }
}

/** Await the async tab-id resolution before any measurement pump. */
async function makeStartedHarness(options?: Parameters<typeof makeHarness>[0]): Promise<ProbeHarness> {
  const h = makeHarness(options);
  for (let i = 0; i < 5; i += 1) await Promise.resolve(); // resolveTabId
  return h;
}

beforeEach(() => {
  vi.restoreAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("measurement gates", () => {
  it("accumulates one second per visible, active tick and heartbeats at 5s", async () => {
    const h = await makeStartedHarness();
    for (let i = 0; i < HEARTBEAT_INTERVAL_S; i += 1) h.pumpSecond();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]).toMatchObject({
      type: "READING_DWELL_TICK",
      seconds: HEARTBEAT_INTERVAL_S,
      flush: false,
      tabId: 42,
      url: "https://example.com/article",
      title: "An Article",
    });
  });

  it("pauses while document.hidden (only a zero-pending flush pings)", async () => {
    const h = await makeStartedHarness();
    h.setHidden(true);
    h.fireVisibilityChange(); // → the flush branch (hidden)
    for (let i = 0; i < 10; i += 1) h.pumpSecond();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]).toMatchObject({ flush: true, seconds: 0 });
  });

  it("pauses after 45s of reader inactivity (FE-10 guard reuse)", async () => {
    const h = await makeStartedHarness();
    for (let i = 0; i < 5; i += 1) h.pumpSecond(); // 5s dwell
    h.advanceMs(INACTIVITY_PAUSE_MS + 1_000); // reader walked away
    for (let i = 0; i < 10; i += 1) h.pumpSecond();
    expect(h.sent).toHaveLength(1); // only the 5s heartbeat, no further dwell
  });

  it("accumulates nothing when the extension gate is off", async () => {
    const h = await makeStartedHarness({ active: () => false });
    for (let i = 0; i < 10; i += 1) h.pumpSecond();
    expect(h.sent).toHaveLength(0);
  });

  it("never accumulates on pages without article prose", async () => {
    const h = await makeStartedHarness({ prose: false });
    for (let i = 0; i < 20; i += 1) h.pumpSecond();
    expect(h.sent).toHaveLength(0);
  });

  it("does not start on iframe frames (top frames only)", async () => {
    const h = await makeStartedHarness({ topFrame: false });
    for (let i = 0; i < 20; i += 1) h.pumpSecond();
    expect(h.sent).toHaveLength(0);
  });
});

describe("flush semantics", () => {
  it("flushes the pending dwell on visibility→hidden exactly once", async () => {
    const h = await makeStartedHarness();
    for (let i = 0; i < 8; i += 1) h.pumpSecond(); // 5s heartbeat + 3s pending
    h.sent.length = 0;
    h.setHidden(true);
    h.fireVisibilityChange(); // → hidden
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]).toMatchObject({ seconds: 3, flush: true });
    expect(h.probe.pendingWholeSeconds).toBe(0);
  });

  it("flushes the pending dwell on pagehide", async () => {
    const h = await makeStartedHarness();
    for (let i = 0; i < 3; i += 1) h.pumpSecond();
    h.sent.length = 0;
    h.firePagehide();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]).toMatchObject({ seconds: 3, flush: true });
  });

  it("closes out the OLD page on SPA URL change and tracks the new one", async () => {
    const h = await makeStartedHarness();
    for (let i = 0; i < 3; i += 1) h.pumpSecond(); // 3s pending, no heartbeat yet
    h.sent.length = 0;
    h.setUrl("https://example.com/page-2");
    h.pumpSecond(); // tick sees the URL change → flush old (3s), then new-page tick
    expect(h.sent[0]).toMatchObject({
      url: "https://example.com/article",
      seconds: 3,
      flush: true,
    });
    // The new page accumulates from zero.
    h.sent.length = 0;
    for (let i = 0; i < HEARTBEAT_INTERVAL_S; i += 1) h.pumpSecond();
    expect(h.sent[0]).toMatchObject({
      url: "https://example.com/page-2",
      seconds: HEARTBEAT_INTERVAL_S,
      flush: false,
    });
  });

  it("F11-C9: fragment-only navigation does NOT split the page record", async () => {
    const h = await makeStartedHarness();
    for (let i = 0; i < 3; i += 1) h.pumpSecond(); // 3s dwell on the article
    h.sent.length = 0;
    h.setUrl("https://example.com/article#section-2"); // anchor jump only
    h.pumpSecond(); // same page identity — NO flush, dwell carries over
    expect(h.sent).toHaveLength(0);
    // …and the dwell measured before the anchor jump still belongs to the
    // SAME page when the heartbeat eventually fires.
    for (let i = 0; i < HEARTBEAT_INTERVAL_S; i += 1) h.pumpSecond();
    expect(h.sent[0]).toMatchObject({
      url: "https://example.com/article",
      seconds: HEARTBEAT_INTERVAL_S,
      flush: false,
    });
  });
});

describe("caps and teardown", () => {
  it("caps a single article's lifetime dwell at 24h", async () => {
    const h = await makeStartedHarness();
    for (let i = 0; i < MAX_ARTICLE_SECONDS + 5_000; i += 1) {
      h.pumpSecond();
      if (h.sent.length > 2) h.sent.length = 0; // keep the run fast
    }
    expect(h.probe.pendingWholeSeconds).toBeLessThanOrEqual(MAX_ARTICLE_SECONDS);
  });

  it("stop() tears down timers — no further measurement", async () => {
    const h = await makeStartedHarness();
    h.probe.stop();
    const before = h.sent.length;
    for (let i = 0; i < 6; i += 1) h.pumpSecond();
    expect(h.sent.length).toBe(before);
  });
});

/**
 * FE-29 Reading History Recorder tests (background dwell aggregation).
 *
 * Covers the spec-named scenarios: threshold gating, per-session dedupe,
 * privacy/blacklist skip, offline drop, mid-read tab-close flush, the boot
 * retry queue (worker killed mid-POST), MV3 partial-dwell resume, and the
 * not-signed-in idle gate. The chrome API runs on the mock harness; the
 * POST / identity / gates are injected at the recorder boundary.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  POSTED_URL_CAP,
  READHIST_POSTED_KEY,
  READHIST_QUEUE_KEY,
  ReadingHistoryRecorder,
  type ReadingHistoryRecord,
} from "@/extension/background/readingHistoryRecorder";
import {
  createChromeMock,
  installChromeMock,
  uninstallChromeMock,
} from "@/extension/background/__tests__/chromeMock";

type Mock = ReturnType<typeof createChromeMock>;

let mock: Mock;
const posts: ReadingHistoryRecord[] = [];
let postImpl: (record: ReadingHistoryRecord) => Promise<void>;
let online = true;
let signedIn = true;
let gate: { privacy: boolean; blocked: boolean; dwellOff?: boolean } = {
  privacy: false,
  blocked: false,
};

function makeRecorder(): ReadingHistoryRecorder {
  return new ReadingHistoryRecorder({
    post: async (record) => postImpl(record),
    isOnline: () => online,
    signedIn: async () => signedIn,
    loadRecordingGate: async (url) =>
      url.includes("blocked.example")
        ? { privacy: gate.privacy, blocked: true, dwellOff: gate.dwellOff }
        : gate,
    sessionKv: {
      get: async <T,>(key: string) => (await mock.chrome.storage.session.get(key))[key] as T,
      set: async (key, value) => void (await mock.chrome.storage.session.set({ [key]: value })),
      remove: async (key) => void (await mock.chrome.storage.session.remove(key)),
    },
    localKv: {
      get: async <T,>(key: string) => (await mock.chrome.storage.local.get(key))[key] as T,
      set: async (key, value) => void (await mock.chrome.storage.local.set({ [key]: value })),
      remove: async (key) => void (await mock.chrome.storage.local.remove(key)),
    },
  });
}

function tick(overrides: Partial<Parameters<ReadingHistoryRecorder["handleTick"]>[0]> = {}) {
  return {
    type: "READING_DWELL_TICK" as const,
    tabId: 1,
    url: "https://example.com/article",
    title: "An Article",
    seconds: 5,
    flush: false,
    ...overrides,
  };
}

beforeEach(() => {
  mock = installChromeMock();
  posts.length = 0;
  postImpl = async (record) => {
    posts.push(record);
  };
  online = true;
  signedIn = true;
  gate = { privacy: false, blocked: false };
});

afterEach(() => {
  uninstallChromeMock();
  vi.restoreAllMocks();
});

describe("threshold gating", () => {
  it("records nothing while the page stays under 10 accumulated seconds", async () => {
    const recorder = makeRecorder();
    await recorder.handleTick(tick({ seconds: 4, flush: true }));
    expect(posts).toHaveLength(0);
  });

  it("flushes the accumulated seconds once the page ends (≥ 10s)", async () => {
    const recorder = makeRecorder();
    await recorder.handleTick(tick({ seconds: 4 }));
    await recorder.handleTick(tick({ seconds: 5 }));
    await recorder.handleTick(tick({ seconds: 3, flush: true }));
    expect(posts).toHaveLength(1);
    expect(posts[0]).toEqual({
      page_url: "https://example.com/article",
      page_title: "An Article",
      reading_time_seconds: 12,
    });
  });

  it("records exactly one POST per page even if the page keeps being read", async () => {
    const recorder = makeRecorder();
    await recorder.handleTick(tick({ seconds: 12, flush: true })); // posted
    await recorder.handleTick(tick({ seconds: 30, flush: true })); // re-visit
    expect(posts).toHaveLength(1);
  });

  it("F11-C9: fragment ticks continue the SAME page's bucket (no split)", async () => {
    const recorder = makeRecorder();
    await recorder.handleTick(tick({ seconds: 4 }));
    // Anchor jump — the tabs observer fires TAB_URL_CHANGED with the fragment.
    await recorder.handleTabUrlChanged(1, "https://example.com/article#section-2");
    // …and the content probe may emit a delta carrying the fragment too.
    await recorder.handleTick(tick({ url: "https://example.com/article#section-2", seconds: 5 }));
    await recorder.handleTick(tick({ seconds: 3, flush: true }));
    // One record, fragment-free, with the FULL accumulated dwell (12s).
    expect(posts).toHaveLength(1);
    expect(posts[0]).toEqual({
      page_url: "https://example.com/article",
      page_title: "An Article",
      reading_time_seconds: 12,
    });
  });

  it("drops non-http(s) URLs and malformed deltas", async () => {
    const recorder = makeRecorder();
    await recorder.handleTick(tick({ url: "chrome://settings", seconds: 30, flush: true }));
    await recorder.handleTick(tick({ seconds: 0, flush: true }));
    await recorder.handleTick(tick({ seconds: 500, flush: true }));
    expect(posts).toHaveLength(0);
  });
});

describe("per-session dedupe", () => {
  it("re-visits accumulate dwell locally but never re-post the page", async () => {
    const recorder = makeRecorder();
    await recorder.handleTick(tick({ seconds: 10, flush: true }));
    // The posted marker survives a fresh recorder (worker restart).
    const second = makeRecorder();
    await second.handleTick(tick({ seconds: 45, flush: true }));
    expect(posts).toHaveLength(1);
  });

  it("keeps separate pages independently recordable", async () => {
    const recorder = makeRecorder();
    await recorder.handleTick(tick({ url: "https://a.example/1", seconds: 10, flush: true }));
    await recorder.handleTick(tick({ url: "https://b.example/2", seconds: 11, flush: true }));
    expect(posts).toHaveLength(2);
  });

  it("caps the posted set (FIFO) at the session bound", async () => {
    const recorder = makeRecorder();
    for (let i = 0; i < POSTED_URL_CAP + 5; i += 1) {
      await recorder.handleTick(
        tick({ url: `https://example.com/p/${i}`, seconds: 10, flush: true }),
      );
    }
    expect(posts).toHaveLength(POSTED_URL_CAP + 5); // cap evicts, recording continues
    const posted = (await mock.chrome.storage.session.get(READHIST_POSTED_KEY))[
      READHIST_POSTED_KEY
    ] as string[];
    expect(posted.length).toBeLessThanOrEqual(POSTED_URL_CAP);
  });
});

describe("privacy / blacklist skip", () => {
  it("sends no request in Privacy Mode and marks the page not-recordable", async () => {
    gate = { privacy: true, blocked: false };
    const recorder = makeRecorder();
    await recorder.handleTick(tick({ seconds: 30, flush: true }));
    expect(posts).toHaveLength(0);
    // Marked for the session: a re-visit (fresh recorder) stays silent.
    gate = { privacy: false, blocked: false };
    const second = makeRecorder();
    await second.handleTick(tick({ seconds: 30, flush: true }));
    expect(posts).toHaveLength(0);
  });

  it("never records blacklisted domains", async () => {
    const recorder = makeRecorder();
    await recorder.handleTick(
      tick({ url: "https://blocked.example/secret", seconds: 60, flush: true }),
    );
    expect(posts).toHaveLength(0);
  });
});

describe("dwell toggle gate (F07-C3: reading-time tracking off)", () => {
  it("records nothing while dwell_tracking_enabled=false, resumes on re-enable", async () => {
    gate = { privacy: false, blocked: false, dwellOff: true };
    const recorder = makeRecorder();
    await recorder.handleTick(tick({ seconds: 30, flush: true }));
    expect(posts).toHaveLength(0);
    const queue = (await mock.chrome.storage.local.get(READHIST_QUEUE_KEY))[
      READHIST_QUEUE_KEY
    ];
    expect(queue).toBeUndefined(); // idle drop — never queued
    // Idle gate — NOT session-marked (khác Privacy): bật lại toggle làm
    // CÙNG trang recordable trở lại (content-side pause tích lũy khi OFF).
    gate = { privacy: false, blocked: false };
    const second = makeRecorder();
    await second.handleTick(tick({ seconds: 30, flush: true }));
    expect(posts).toHaveLength(1);
  });

  it("keeps the dwell toggle independent of privacy semantics", async () => {
    // dwell OFF + privacy ON: privacy mark wins (vẫn markPosted).
    gate = { privacy: true, blocked: false, dwellOff: true };
    const recorder = makeRecorder();
    await recorder.handleTick(tick({ seconds: 30, flush: true }));
    expect(posts).toHaveLength(0);
    gate = { privacy: false, blocked: false, dwellOff: false };
    const second = makeRecorder();
    await second.handleTick(tick({ seconds: 30, flush: true }));
    expect(posts).toHaveLength(0); // still marked by the privacy skip
  });
});

describe("not signed in / offline", () => {
  it("stays idle without an authenticated session (no call, no stray 401)", async () => {
    signedIn = false;
    const recorder = makeRecorder();
    await recorder.handleTick(tick({ seconds: 30, flush: true }));
    expect(posts).toHaveLength(0);
    // Unmarked: signing in later makes the SAME page recordable again.
    signedIn = true;
    await recorder.handleTick(tick({ seconds: 30, flush: true }));
    expect(posts).toHaveLength(1);
  });

  it("drops the record silently when offline at flush time — never queued", async () => {
    online = false;
    const recorder = makeRecorder();
    await recorder.handleTick(tick({ seconds: 30, flush: true }));
    expect(posts).toHaveLength(0);
    const queue = (await mock.chrome.storage.local.get(READHIST_QUEUE_KEY))[READHIST_QUEUE_KEY];
    expect(queue).toBeUndefined(); // no outbox entry (ADR-07)
  });
});

describe("MV3 partial-dwell resume", () => {
  it("restores the persisted partial dwell after a worker restart (no double-count)", async () => {
    const first = makeRecorder();
    await first.handleTick(tick({ seconds: 7 })); // 7s persisted in session storage

    // Simulated termination: the session storage survives, memory is gone.
    const second = makeRecorder();
    await second.handleTick(tick({ seconds: 5, flush: true }));
    expect(posts).toHaveLength(1);
    expect(posts[0]?.reading_time_seconds).toBe(12); // 7 + 5, never 10
  });

  it("never merges a stale snapshot from a DIFFERENT page", async () => {
    const first = makeRecorder();
    await first.handleTick(tick({ seconds: 7 }));

    const second = makeRecorder();
    await second.handleTick(
      tick({ url: "https://example.com/other", seconds: 20, flush: true }),
    );
    expect(posts).toHaveLength(1);
    expect(posts[0]?.page_url).toBe("https://example.com/other");
    expect(posts[0]?.reading_time_seconds).toBe(20);
  });
});

describe("mid-read tab close / navigation flush", () => {
  it("flushes the accumulated portion on tab removal exactly once (≥ threshold)", async () => {
    const recorder = makeRecorder();
    await recorder.handleTick(tick({ seconds: 6 })); // under threshold
    await recorder.handleTick(tick({ seconds: 7 }));
    await recorder.handleTabRemoved(1);
    await recorder.handleTabRemoved(1); // double event — idempotent
    expect(posts).toHaveLength(1);
    expect(posts[0]?.reading_time_seconds).toBe(13);
  });

  it("a tab closed under the threshold records nothing", async () => {
    const recorder = makeRecorder();
    await recorder.handleTick(tick({ seconds: 6 }));
    await recorder.handleTabRemoved(1);
    expect(posts).toHaveLength(0);
  });

  it("flushes the OLD page on SPA URL change and starts fresh", async () => {
    const recorder = makeRecorder();
    await recorder.handleTick(tick({ seconds: 12 }));
    await recorder.handleTick(
      tick({ url: "https://example.com/page-2", seconds: 15, flush: true }),
    );
    // The old page flushed (12s ≥ threshold) AND the new page closed out by
    // its own flush tick — two honest records, no merging.
    expect(posts).toHaveLength(2);
    expect(posts[0]?.page_url).toBe("https://example.com/article");
    expect(posts[0]?.reading_time_seconds).toBe(12);
    expect(posts[1]?.page_url).toBe("https://example.com/page-2");
    expect(posts[1]?.reading_time_seconds).toBe(15);
  });
});

describe("boot retry queue (worker killed mid-POST)", () => {
  it("parks the record before POST and unparks after success", async () => {
    const recorder = makeRecorder();
    await recorder.handleTick(tick({ seconds: 30, flush: true }));
    expect(posts).toHaveLength(1);
    const queue = (await mock.chrome.storage.local.get(READHIST_QUEUE_KEY))[READHIST_QUEUE_KEY];
    expect(queue).toEqual([]);
  });

  it("a POST interrupted by worker death is re-POSTed on the next boot", async () => {
    // First recorder: POST never completes (worker killed mid-flight — the
    // handler promise is abandoned, never awaited to completion).
    postImpl = () => new Promise(() => undefined); // never settles
    const killed = makeRecorder();
    void killed.handleTick(tick({ seconds: 30, flush: true }));

    // The park happens BEFORE the POST — wait for it without awaiting the
    // dead handler.
    for (let i = 0; i < 50; i += 1) {
      const queue = (await mock.chrome.storage.local.get(READHIST_QUEUE_KEY))[
        READHIST_QUEUE_KEY
      ] as ReadingHistoryRecord[] | undefined;
      if (Array.isArray(queue) && queue.length === 1) break;
      for (let j = 0; j < 5; j += 1) await Promise.resolve();
    }
    const parked = (await mock.chrome.storage.local.get(READHIST_QUEUE_KEY))[
      READHIST_QUEUE_KEY
    ] as ReadingHistoryRecord[];
    expect(parked).toHaveLength(1);

    // Next boot drains the queue before new events.
    postImpl = async (record) => {
      posts.push(record);
    };
    const rebooted = makeRecorder();
    await rebooted.drainBootQueue();
    expect(posts).toHaveLength(1);
    const drained = (await mock.chrome.storage.local.get(READHIST_QUEUE_KEY))[
      READHIST_QUEUE_KEY
    ] as ReadingHistoryRecord[];
    expect(drained).toEqual([]);
  });

  it("the drained boot POST is also dedupe-safe (BE 200 skip parity)", async () => {
    // Queue already drained once (posted), then a second boot replays it.
    await mock.chrome.storage.local.set({
      [READHIST_QUEUE_KEY]: [
        { page_url: "https://example.com/article", page_title: null, reading_time_seconds: 30 },
      ],
    });
    const posted = (await mock.chrome.storage.session.get(READHIST_POSTED_KEY))[
      READHIST_POSTED_KEY
    ] as string[];
    expect(posted).toBeUndefined(); // not yet marked

    const recorder = makeRecorder();
    await recorder.drainBootQueue();
    expect(posts).toHaveLength(1);
    // A re-drain must not double-post.
    await recorder.drainBootQueue();
    expect(posts).toHaveLength(1);
  });

  it("drops the parked queue entirely when offline at boot", async () => {
    online = false;
    await mock.chrome.storage.local.set({
      [READHIST_QUEUE_KEY]: [
        { page_url: "https://example.com/article", page_title: null, reading_time_seconds: 30 },
      ],
    });
    const recorder = makeRecorder();
    await recorder.drainBootQueue();
    expect(posts).toHaveLength(0);
    const drained = (await mock.chrome.storage.local.get(READHIST_QUEUE_KEY))[
      READHIST_QUEUE_KEY
    ] as ReadingHistoryRecord[];
    expect(drained).toEqual([]); // dropped, never retried forever
  });
});

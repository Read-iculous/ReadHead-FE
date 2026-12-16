/**
 * Tab Isolation Coordinator tests (FE-11) — rapid-tab-switch requestId
 * guard, session re-keying (same page of a tab keeps its id, another page
 * or another tab never shares it),
 * welcome-view fallback for history-less tabs, clear-conversation re-key
 * and tab-removed cleanup. Storage is an injectable in-memory fake with
 * manually-gated reads — no fake timers.
 */
import { describe, expect, it, vi } from "vitest";
import {
  TabIsolationCoordinator,
  type TabView,
} from "@/extension/sidepanel/tabIsolation";
import type { KvStorage } from "@/shared/services/storageAdapter";

/** In-memory KvStorage; reads can be parked on a manual gate per key. */
function makeStorage() {
  const map = new Map<string, unknown>();
  interface Gate {
    arrivedFn: () => void;
    release?: () => void;
  }
  const gates = new Map<string, Gate>();

  const storage: KvStorage & {
    parkNextRead: (key: string) => { waitArrival: Promise<void>; release: () => void };
    has: (key: string) => boolean;
  } = {
    async get<T>(key: string): Promise<T | null> {
      const gate = gates.get(key);
      if (gate) {
        gates.delete(key);
        gate.arrivedFn(); // tell the test the read reached the gate
        await new Promise<void>((resolve) => {
          gate.release = resolve; // …and block until the test releases it
        });
      }
      return (map.get(key) as T) ?? null;
    },
    async set<T>(key: string, value: T): Promise<void> {
      map.set(key, value);
    },
    async remove(key: string): Promise<void> {
      map.delete(key);
    },
    async keys(): Promise<string[]> {
      return [...map.keys()];
    },
    has: (key: string) => map.has(key),
    parkNextRead(key: string) {
      let arrivedFn!: () => void;
      const waitArrival = new Promise<void>((resolve) => {
        arrivedFn = resolve;
      });
      const gate: Gate = { arrivedFn };
      gates.set(key, gate);
      return {
        waitArrival,
        release: () => gate.release?.(), // direct ref — get() deletes the map entry
      };
    },
  };
  return { storage, map, parkNextRead: storage.parkNextRead };
}

function makeUuids() {
  let counter = 0;
  return () => `uuid-${(counter += 1)}`;
}

const URL_A = "https://techcrunch.example/article-a";
const URL_B = "https://wiki.example/article-b";

describe("TabIsolationCoordinator — rapid tab switching (FE-11 AC)", () => {
  it("F11-C9: view.pageUrl strips the fragment (panel identity = page, not anchor)", async () => {
    const { storage } = makeStorage();
    const coordinator = new TabIsolationCoordinator({ storage, uuid: makeUuids() });
    const view = await coordinator.activate(1, "https://techcrunch.example/article-a#section", "Tab A");
    expect(view?.pageUrl).toBe("https://techcrunch.example/article-a");
    // Query stays part of identity.
    const view2 = await coordinator.activate(2, "https://wiki.example/b?utm=x#ref", "Tab B");
    expect(view2?.pageUrl).toBe("https://wiki.example/b?utm=x");
  });

  it("a stale activation never overwrites the view (requestId guard)", async () => {
    const { storage, parkNextRead } = makeStorage();
    const uuid = makeUuids();
    const activated: TabView[] = [];
    const coordinator = new TabIsolationCoordinator({
      storage,
      uuid,
      onActivate: (view) => activated.push(view),
    });

    // Tab A's session lookup is parked mid-flight (gate registered BEFORE
    // activate — the storage read hits it synchronously)…
    const gate = parkNextRead("readhead.tabsession.1");
    const stale = coordinator.activate(1, URL_A, "Tab A");
    await gate.waitArrival;
    // …meanwhile tab B activates and completes.
    const winner = await coordinator.activate(2, URL_B, "Tab B");
    expect(winner?.tabId).toBe(2);
    expect(winner?.readingSessionId).toBe("uuid-1"); // B minted FIRST (A parked)

    // Tab A finally resolves — it must be dropped, not paint.
    gate.release();
    const result = await stale;
    expect(result).toBeNull();
    expect(coordinator.view?.tabId).toBe(2);
    expect(activated.map((entry) => entry.tabId)).toEqual([2]);
  });

  it("switches 5 tabs rapidly and lands on the last one", async () => {
    const { storage } = makeStorage();
    const coordinator = new TabIsolationCoordinator({ storage, uuid: makeUuids() });

    for (let tabId = 1; tabId <= 5; tabId += 1) {
      void coordinator.activate(tabId, `https://t${tabId}.example/x`, null);
    }
    const final = await coordinator.activate(5, "https://t5.example/x", "Last");
    expect(final?.tabId).toBe(5);
    expect(coordinator.view?.tabId).toBe(5);
  });
});

describe("TabIsolationCoordinator — session re-keying (ADR-12)", () => {
  it("keeps a tab's session id across re-activations, never across tabs", async () => {
    const { storage } = makeStorage();
    const coordinator = new TabIsolationCoordinator({ storage, uuid: makeUuids() });

    const first = await coordinator.activate(1, URL_A, null);
    const again = await coordinator.activate(1, URL_A, "retitled");
    expect(again?.readingSessionId).toBe(first?.readingSessionId);

    const other = await coordinator.activate(2, URL_B, null);
    expect(other?.readingSessionId).not.toBe(first?.readingSessionId);

    // Back to tab 1: its original session id is still there.
    const back = await coordinator.activate(1, URL_A, null);
    expect(back?.readingSessionId).toBe(first?.readingSessionId);
  });

  it("L1: navigating the SAME tab to another page activates a fresh session", async () => {
    const { storage } = makeStorage();
    const coordinator = new TabIsolationCoordinator({ storage, uuid: makeUuids() });

    const onA = await coordinator.activate(1, URL_A, "A");
    const onB = await coordinator.activate(1, URL_B, "B");
    expect(onB?.readingSessionId).not.toBe(onA?.readingSessionId);
    // A fragment jump is the same page — no re-key.
    const anchor = await coordinator.activate(1, `${URL_B}#part-2`, "B");
    expect(anchor?.readingSessionId).toBe(onB?.readingSessionId);
    // Back to page A in the same tab → its own session (and thread) again.
    const back = await coordinator.activate(1, URL_A, "A");
    expect(back?.readingSessionId).toBe(onA?.readingSessionId);
  });

  it("clearConversation re-keys only the current page of the tab", async () => {
    const { storage } = makeStorage();
    const coordinator = new TabIsolationCoordinator({ storage, uuid: makeUuids() });
    const onA = await coordinator.activate(1, URL_A, null);
    const onB = await coordinator.activate(1, URL_B, null);

    const cleared = await coordinator.clearConversation();
    expect(cleared?.readingSessionId).not.toBe(onB?.readingSessionId);
    const back = await coordinator.activate(1, URL_A, null);
    expect(back?.readingSessionId).toBe(onA?.readingSessionId);
  });

  it("persisted ids survive coordinator recreation (panel reopened)", async () => {
    const { storage } = makeStorage();
    const first = await new TabIsolationCoordinator({ storage, uuid: makeUuids() }).activate(
      7,
      URL_A,
      null,
    );

    const second = await new TabIsolationCoordinator({
      storage,
      uuid: makeUuids(),
    }).activate(7, URL_A, null);
    expect(second?.readingSessionId).toBe(first?.readingSessionId);
  });

  it("clearConversation re-keys the SAME tab with a fresh session id", async () => {
    const { storage } = makeStorage();
    const coordinator = new TabIsolationCoordinator({ storage, uuid: makeUuids() });
    await coordinator.activate(3, URL_A, null);

    const cleared = await coordinator.clearConversation();
    expect(cleared?.tabId).toBe(3);
    expect(cleared?.readingSessionId).toBe("uuid-2"); // fresh id minted
    expect(storage.has("readhead.tabsession.3")).toBe(true); // re-persisted
  });
});

describe("TabIsolationCoordinator — welcome-view fallback & lifecycle", () => {
  it("history-less tabs report hasHistory=false (welcome view renders)", async () => {
    const { storage } = makeStorage();
    const coordinator = new TabIsolationCoordinator({ storage, uuid: makeUuids() });
    const view = await coordinator.activate(9, URL_B, "Fresh tab");
    expect(view?.hasHistory).toBe(false);
  });

  it("tab removal drops the session id and the view", async () => {
    const { storage } = makeStorage();
    const coordinator = new TabIsolationCoordinator({ storage, uuid: makeUuids() });
    await coordinator.activate(4, URL_A, null);
    expect(storage.has("readhead.tabsession.4")).toBe(true);

    await coordinator.handleTabRemoved(4);
    expect(storage.has("readhead.tabsession.4")).toBe(false);
    expect(coordinator.view).toBeNull();

    // Re-activating the same tab id later mints a brand-new session.
    const revived = await coordinator.activate(4, URL_A, null);
    expect(revived?.readingSessionId).toBe("uuid-2");
  });

  it("clearConversation without an active view is a safe no-op", async () => {
    const { storage } = makeStorage();
    const coordinator = new TabIsolationCoordinator({ storage, uuid: makeUuids() });
    expect(await coordinator.clearConversation()).toBeNull();
  });

  it("storage failures never crash activation (session is best-effort)", async () => {
    const failing: KvStorage = {
      get: () => Promise.reject(new Error("boom")),
      set: () => Promise.reject(new Error("boom")),
      remove: () => Promise.reject(new Error("boom")),
      keys: () => Promise.resolve([]),
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const coordinator = new TabIsolationCoordinator({ storage: failing, uuid: makeUuids() });
      const view = await coordinator.activate(1, URL_A, null);
      expect(view?.readingSessionId).toBe("uuid-1");
    } finally {
      warn.mockRestore();
    }
  });
});

/**
 * L6: the worker drops reading sessions of closed tabs (even with no Side
 * Panel open) and sweeps records of tabs that no longer exist at boot.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { KvStorage } from "@/shared/services/storageAdapter";
import { registerTabSessionJanitor, sweepTabSessionsNow } from "@/extension/background/tabSessionJanitor";
import { tabSessionKey } from "@/shared/services/tabSession";

function makeStorage(entries: Record<string, unknown>) {
  const map = new Map<string, unknown>(Object.entries(entries));
  const storage: KvStorage = {
    get: async <T,>(key: string) => (map.get(key) as T) ?? null,
    set: async <T,>(key: string, value: T) => {
      map.set(key, value);
    },
    remove: async (key: string) => {
      map.delete(key);
    },
    keys: async () => [...map.keys()],
  };
  return { storage, map };
}

const record = (sessionId: string) => ({ pages: [{ pageKey: "https://a.example/", sessionId }] });

function stubChrome(query: () => Promise<Array<{ id?: number }>>) {
  const removedListeners: Array<(tabId: number) => void> = [];
  vi.stubGlobal("chrome", {
    tabs: {
      query: vi.fn(query),
      onRemoved: { addListener: (fn: (tabId: number) => void) => removedListeners.push(fn) },
    },
  });
  return removedListeners;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("tabSessionJanitor", () => {
  it("boot sweep drops records of tabs that are not open (browser restart renumbers tabs)", async () => {
    stubChrome(async () => [{ id: 1 }, {}]);
    const { storage, map } = makeStorage({
      [tabSessionKey(1)]: record("live"),
      [tabSessionKey(12)]: record("yesterday"),
      "readhead.chat.yesterday": {},
    });
    expect(await sweepTabSessionsNow(storage)).toBe(1);
    expect(map.has(tabSessionKey(1))).toBe(true);
    expect(map.has(tabSessionKey(12))).toBe(false);
    expect(map.has("readhead.chat.yesterday")).toBe(false);
  });

  it("never sweeps blindly when the open tabs cannot be listed", async () => {
    stubChrome(() => Promise.reject(new Error("no windows")));
    const { storage, map } = makeStorage({ [tabSessionKey(12)]: record("x") });
    expect(await sweepTabSessionsNow(storage)).toBe(0);
    expect(map.has(tabSessionKey(12))).toBe(true);
  });

  it("tabs.onRemoved drops the closed tab's sessions without any panel open", async () => {
    const listeners = stubChrome(async () => [{ id: 4 }]);
    const { storage, map } = makeStorage({
      [tabSessionKey(4)]: record("closing"),
      "readhead.chat.closing": {},
    });
    registerTabSessionJanitor(storage);
    expect(listeners).toHaveLength(1);
    listeners[0](4);
    await vi.waitFor(() => expect(map.has(tabSessionKey(4))).toBe(false));
    expect(map.has("readhead.chat.closing")).toBe(false);
  });
});

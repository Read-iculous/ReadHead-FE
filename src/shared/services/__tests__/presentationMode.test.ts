/**
 * FE-34 — presentation mode: the "Kiểu trình bày" setting resolves with the
 * documented bubble default, reads the cached settings fail-safely and
 * pushes LIVE changes (Web Portal → /sync → chrome.storage) to listeners.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHAT_SURFACE_PAGE,
  chatSurfaceUrl,
  readPresentationMode,
  resolvePresentationMode,
  subscribePresentationMode,
} from "@/shared/services/presentationMode";
import {
  setStorageAdapter,
  getStorageAdapter,
  STORAGE_KEYS,
  type KvStorage,
} from "@/shared/services/storageAdapter";

function mapAdapter(): KvStorage {
  const map = new Map<string, unknown>();
  return {
    async get<T>(key: string) {
      return (map.get(key) as T | undefined) ?? null;
    },
    async set<T>(key: string, value: T) {
      map.set(key, value);
    },
    async remove(key: string) {
      map.delete(key);
    },
    async keys() {
      return [...map.keys()];
    },
  };
}

type ChangeListener = (
  changes: Record<string, { newValue?: unknown }>,
  area: string,
) => void;

/** Install a chrome stub whose storage.onChanged listeners are capturable. */
function stubChromeStorage(): { listeners: ChangeListener[] } {
  const listeners: ChangeListener[] = [];
  vi.stubGlobal("chrome", {
    storage: {
      onChanged: {
        addListener: (fn: ChangeListener) => listeners.push(fn),
        removeListener: (fn: ChangeListener) => {
          const index = listeners.indexOf(fn);
          if (index >= 0) listeners.splice(index, 1);
        },
      },
    },
  });
  return { listeners };
}

beforeEach(() => {
  setStorageAdapter(mapAdapter());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("resolvePresentationMode (Spec v2 §3.6)", () => {
  it("defaults to bubble (owner decision) when the field is absent", () => {
    expect(resolvePresentationMode(null)).toBe("bubble");
    expect(resolvePresentationMode(undefined)).toBe("bubble");
    expect(resolvePresentationMode({})).toBe("bubble");
  });

  it("honors an explicit side_panel choice", () => {
    expect(resolvePresentationMode({ presentation_mode: "side_panel" })).toBe("side_panel");
    expect(resolvePresentationMode({ presentation_mode: "bubble" })).toBe("bubble");
  });
});

describe("readPresentationMode", () => {
  it("reads the cached settings record", async () => {
    await getStorageAdapter().set(STORAGE_KEYS.settings, { presentation_mode: "side_panel" });
    await expect(readPresentationMode()).resolves.toBe("side_panel");
  });

  it("falls back to bubble on storage failure (fail-safe)", async () => {
    setStorageAdapter({
      ...mapAdapter(),
      async get() {
        throw new Error("storage hiccup");
      },
    });
    await expect(readPresentationMode()).resolves.toBe("bubble");
  });
});

describe("subscribePresentationMode (live switch — no reload)", () => {
  it("fires with the resolved mode when the settings key changes", () => {
    const { listeners } = stubChromeStorage();
    const seen: string[] = [];
    const unsubscribe = subscribePresentationMode((mode) => seen.push(mode));

    expect(listeners).toHaveLength(1);
    listeners[0]({ [STORAGE_KEYS.settings]: { newValue: { presentation_mode: "side_panel" } } }, "local");
    listeners[0]({ [STORAGE_KEYS.settings]: { newValue: {} } }, "local");
    // Other keys / areas are ignored.
    listeners[0]({ unrelated: { newValue: 1 } }, "local");
    listeners[0]({ [STORAGE_KEYS.settings]: { newValue: {} } }, "sync");

    expect(seen).toEqual(["side_panel", "bubble"]);

    unsubscribe();
    expect(listeners).toHaveLength(0);
  });

  it("no-ops without a chrome context (web portal / tests)", () => {
    const unsubscribe = subscribePresentationMode(() => {
      throw new Error("must never fire");
    });
    expect(() => unsubscribe()).not.toThrow();
  });
});

describe("chatSurfaceUrl", () => {
  it("resolves the extension page inside an extension context", () => {
    vi.stubGlobal("chrome", {
      runtime: { getURL: (path: string) => `chrome-extension://testext/${path}` },
    });
    expect(chatSurfaceUrl()).toBe(`chrome-extension://testext/${CHAT_SURFACE_PAGE}`);
  });

  it("returns an empty string outside an extension context", () => {
    expect(chatSurfaceUrl()).toBe("");
  });
});

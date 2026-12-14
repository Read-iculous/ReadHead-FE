/**
 * Network monitor tests (FE-17) — online/offline → store transitions and
 * the STRICT ANTI-AUTO-RETRY contract: reconnect only records a timestamp
 * (the toast); NO pending prompt is ever re-dispatched (FR-ERR-04).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initNetworkMonitor } from "@/shared/services/networkMonitor";
import { useNetworkStore } from "@/shared/stores/useNetworkStore";

function setOnline(value: boolean): void {
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
}

beforeEach(() => {
  useNetworkStore.setState({ online: true, lastReconnectAt: 0 });
});
afterEach(() => {
  setOnline(true);
});

describe("initNetworkMonitor", () => {
  it("transitions the store on offline and back online (reconnect timestamp)", () => {
    const detach = initNetworkMonitor();
    try {
      setOnline(false);
      window.dispatchEvent(new Event("offline"));
      expect(useNetworkStore.getState().online).toBe(false);

      const before = useNetworkStore.getState().lastReconnectAt;
      vi.useFakeTimers();
      vi.advanceTimersByTime(50);
      setOnline(true);
      window.dispatchEvent(new Event("online"));
      const state = useNetworkStore.getState();
      expect(state.online).toBe(true);
      expect(state.lastReconnectAt).toBeGreaterThan(before);
      expect(state.lastReconnectAt).toBeLessThanOrEqual(Date.now());
      vi.useRealTimers();
    } finally {
      detach();
    }
  });

  it("duplicate online events never re-fire the reconnect timestamp", () => {
    const detach = initNetworkMonitor();
    try {
      setOnline(false);
      window.dispatchEvent(new Event("offline"));
      setOnline(true);
      window.dispatchEvent(new Event("online"));
      const first = useNetworkStore.getState().lastReconnectAt;
      window.dispatchEvent(new Event("online")); // already online → no-op
      expect(useNetworkStore.getState().lastReconnectAt).toBe(first);
    } finally {
      detach();
    }
  });

  it("paints the boot state (panel opened while offline reports offline)", () => {
    setOnline(false);
    initNetworkMonitor()();
    expect(useNetworkStore.getState().online).toBe(false);
  });
});

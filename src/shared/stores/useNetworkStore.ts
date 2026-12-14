/**
 * Network store (FE-17) — connectivity state + reconnect timestamp for the
 * green toast. Consumed by networkMonitor.ts (which owns the listeners).
 */
import { create } from "zustand";

export interface NetworkState {
  online: boolean;
  /**
   * Timestamp of the LAST offline→online transition (0 = never). The toast
   * layer reacts to changes; 0 initial means "boot, no toast".
   */
  lastReconnectAt: number;
  setOnline: (online: boolean) => void;
}

export const useNetworkStore = create<NetworkState>()((set, get) => ({
  online: typeof navigator !== "undefined" ? navigator.onLine : true,
  lastReconnectAt: 0,
  setOnline: (online) => {
    if (get().online === online) return; // duplicate events are no-ops
    set({ online, lastReconnectAt: online ? Date.now() : get().lastReconnectAt });
  },
}));

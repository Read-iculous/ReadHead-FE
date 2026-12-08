/**
 * Active model store (FE-11) — the model the NEXT prompt uses. Switching
 * updates the active provider state immediately (FE-11 AC); the BE mirror
 * (`settings.default_provider`/`default_model` PATCH) belongs to FE-18 sync,
 * never blocking the in-panel switch.
 *
 * Persisted via the storage adapter (`readhead_active_model`) so the panel
 * remembers the choice across restarts, like a browser zoom level.
 */
import { create } from "zustand";
import type { Provider } from "@/shared/types/api";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";

export interface ActiveModel {
  provider: Provider;
  model: string;
}

export interface ActiveModelState extends ActiveModel {
  setModel: (provider: Provider, model: string) => void;
  /** Rehydrate the persisted selection (boot). */
  hydrate: () => Promise<void>;
}

const INITIAL: ActiveModel = { provider: "gemini", model: "gemini-1.5-flash" };

export const useActiveModelStore = create<ActiveModelState>()((set) => ({
  ...INITIAL,

  setModel: (provider, model) => {
    set({ provider, model });
    void getStorageAdapter()
      .set<ActiveModel>(STORAGE_KEYS.activeModel, { provider, model })
      .catch(() => undefined);
  },

  hydrate: async () => {
    try {
      const persisted = await getStorageAdapter().get<ActiveModel>(
        STORAGE_KEYS.activeModel,
      );
      if (persisted?.provider && persisted?.model) set(persisted);
    } catch {
      // Cache hiccup → keep the default; never block the panel boot.
    }
  },
}));

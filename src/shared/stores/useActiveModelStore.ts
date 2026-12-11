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
  /**
   * FE-18 mirror (settings → active model): adopt the BE-confirmed default
   * (`settings.default_provider`/`default_model`) when the reader has NEVER
   * picked a model themselves. An explicit choice — persisted from an earlier
   * session or made this session — always wins (FE-11: the picker is the
   * source of truth for the next prompt; settings only seed the first one).
   */
  adoptServerDefault: (provider: Provider | null, model: string | null) => Promise<void>;
}

const INITIAL: ActiveModel = { provider: "gemini", model: "gemini-3.5-flash-lite" };

/** True once the reader explicitly picked a model THIS session — the BE
 *  default must never clobber an in-session choice. */
let explicitThisSession = false;

export const useActiveModelStore = create<ActiveModelState>()((set) => ({
  ...INITIAL,

  setModel: (provider, model) => {
    explicitThisSession = true;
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

  adoptServerDefault: async (provider, model) => {
    if (!provider || !model || explicitThisSession) return;
    try {
      const persisted = await getStorageAdapter().get<ActiveModel>(
        STORAGE_KEYS.activeModel,
      );
      // An explicit persisted choice wins over the server default.
      if (persisted?.provider && persisted?.model) return;
    } catch {
      // Cache hiccup → still adopt the server default below.
    }
    set({ provider, model });
  },
}));

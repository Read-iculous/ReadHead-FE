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
   * (`settings.default_provider`/`default_model`). A GENUINE explicit choice
   * — persisted from an earlier session and differing from every known
   * default — always wins (FE-11: the picker is the source of truth for the
   * next prompt; settings only seed the first one). A persisted pick that
   * merely echoes the PREVIOUS server default or the factory initial is NOT
   * a choice: when the server default CHANGES (e.g. a new BYOK key carries a
   * model — F-MODEL-1), the new default is adopted AND persisted so a later
   * hydrate() cannot restore the stale value (owner report 14/12: the panel
   * kept showing/calling `gemini-3.5-flash-lite` after the key set 3.1).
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
    if (!provider || !model) return;
    const adapter = getStorageAdapter();
    // Change detection: remember the last mirrored server default so a stale
    // persisted pick can be told apart from a deliberate choice.
    let lastRecorded: ActiveModel | null = null;
    try {
      lastRecorded = await adapter.get<ActiveModel>(STORAGE_KEYS.serverDefaultModel);
    } catch {
      // Cache hiccup → treat history as unknown (lastRecorded stays null).
    }
    const remember = () => {
      void adapter
        .set<ActiveModel>(STORAGE_KEYS.serverDefaultModel, { provider, model })
        .catch(() => undefined);
    };
    if (explicitThisSession) {
      // An in-session pick wins for this session; history stays current so
      // the NEXT boot can classify the persisted value correctly.
      remember();
      return;
    }
    let persisted: ActiveModel | null = null;
    try {
      persisted = await adapter.get<ActiveModel>(STORAGE_KEYS.activeModel);
    } catch {
      // Cache hiccup → treat as "no pick" (persisted stays null).
    }
    const genuinePick =
      !!persisted?.model &&
      persisted.model !== model && // already the new default — nothing to keep
      persisted.model !== lastRecorded?.model && // echo of the previous default
      persisted.model !== INITIAL.model; // factory fallback, never a choice
    if (genuinePick) {
      remember();
      return;
    }
    // Not a real choice (no pick / echo of a previous default / factory
    // initial): adopt the new server default AND persist it — otherwise the
    // next ModelSelector mount hydrate() would restore the stale value.
    set({ provider, model });
    void adapter
      .set<ActiveModel>(STORAGE_KEYS.activeModel, { provider, model })
      .catch(() => undefined);
    remember();
  },
}));

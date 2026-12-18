/**
 * Settings store (FE-05) — cloud profile cache + optimistic-concurrency
 * writes for `GET/PATCH /users/me/settings`.
 *
 * Auth Gate (no guest mode): editing and hydrating require a session. With
 * no identity, `hydrate()` is a no-op (UI shows a sign-in prompt) and
 * `update()` throws `AuthRequiredError` — there is no pre-login local
 * editing path. Once authenticated, hydrate paints instantly from the
 * storage-adapter cache (`readhead_settings`) then revalidates from the
 * backend, giving offline-friendly reads with server truth on top.
 */
import { create } from "zustand";
import type { Settings, SettingsPatch } from "@/shared/types/settings";
import { ApiError, api } from "@/shared/services/apiClient";
import { currentIdentity } from "@/shared/services/identity";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { setAccessibilityPrefs } from "@/shared/services/accessibilityPrefs";
import { enqueue } from "@/shared/services/outboxQueue";
import { message } from "@/shared/services/messageCatalog";
import { useActiveModelStore } from "@/shared/stores/useActiveModelStore";

/** Thrown when a protected write happens without a session (Auth Gate). */
export class AuthRequiredError extends Error {
  constructor(operation: string) {
    super(message("common.errors.signInTo", `Đăng nhập để ${operation}.`, { operation }));
    this.name = "AuthRequiredError";
  }
}

/**
 * FE-11/FE-18 mirror: every BE-confirmed settings record carries the
 * account's default provider/model — the active-model store adopts it unless
 * the reader already picked a model themselves (explicit choice wins there).
 * Same pattern as the accessibility-profile mirror below.
 */
function mirrorDefaultModel(settings: Settings): void {
  void useActiveModelStore.getState().adoptServerDefault(
    settings.default_provider,
    settings.default_model,
  );
}

export interface SettingsState {
  settings: Settings | null;
  isLoading: boolean;
  /** Last hydrate/update failure for banner rendering (null when healthy). */
  error: unknown | null;
  /** Cache-first hydration; no-op when signed out (Auth Gate contract). */
  hydrate: () => Promise<void>;
  /**
   * Optimistic-concurrency PATCH: sends `{ version, ...patch }`; on 409
   * SETTINGS_VERSION_CONFLICT adopts `server_record` (if present) and rethrows
   * so the UI can ask the user to re-review.
   */
  update: (patch: Omit<SettingsPatch, "version">) => Promise<void>;
  /** Drop local state + cache (logout, account switching). */
  clear: () => Promise<void>;
  /**
   * FE-18: adopt a server-confirmed settings record delivered by the sync
   * pull (`updated_settings`). Version-monotonic (never regress) and only
   * called from syncClient — direct UI writes go through `update()`.
   */
  applyServerSettings: (settings: Settings) => Promise<void>;
}

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  settings: null,
  isLoading: false,
  error: null,

  hydrate: async () => {
    if (!(await currentIdentity())) {
      // Auth Gate: not signed in — nothing to hydrate, no request issued.
      set({ settings: null });
      return;
    }
    // Cache-first paint (instant boot AC), then server revalidation.
    const cached = await getStorageAdapter().get<Settings>(STORAGE_KEYS.settings);
    if (cached && !get().settings) {
      set({ settings: cached });
      mirrorDefaultModel(cached);
    }

    set({ isLoading: true });
    try {
      const settings = await api<Settings>("/users/me/settings");
      set({ settings, error: null });
      await getStorageAdapter().set(STORAGE_KEYS.settings, settings);
      // FE-09: mirror the server's accessibility profile into the local-first
      // prefs store so content scripts pick it up without any session/BE.
      await setAccessibilityPrefs(settings.accessibility_profile);
      mirrorDefaultModel(settings);
    } catch (error) {
      // Keep serving the cache on network failure; surface for a banner.
      set({ error });
    } finally {
      set({ isLoading: false });
    }
  },

  update: async (patch) => {
    const current = get().settings;
    if (!(await currentIdentity()) || !current) {
      throw new AuthRequiredError(message("common.errors.editSettingsOp", "chỉnh sửa cài đặt"));
    }
    set({ isLoading: true });
    try {
      const settings = await api<Settings>("/users/me/settings", {
        method: "PATCH",
        json: { ...patch, version: current.version } satisfies SettingsPatch,
      });
      set({ settings, error: null });
      await getStorageAdapter().set(STORAGE_KEYS.settings, settings);
      // FE-09: a successful PATCH is the BE-confirmed truth — mirror it.
      await setAccessibilityPrefs(settings.accessibility_profile);
      mirrorDefaultModel(settings);
    } catch (error) {
      // FE-18 offline outbox: while offline the change is QUEUED as a sync
      // update mutation (version-aware push on reconnect) and applied
      // optimistically locally — the user's edit is never lost (ADR-07).
      // Only explicit offline state queues; online API errors keep the
      // direct-write behavior (409 SETTINGS_VERSION_CONFLICT recovery etc).
      if (!(error instanceof ApiError) && typeof navigator !== "undefined" && !navigator.onLine) {
        await enqueue({
          entity_type: "settings",
          action: "update",
          entity_id: current.id,
          base_version: current.version,
          payload: patch,
        }).catch(() => undefined); // outbox full → refuse-to-queue (banner)
        const merged = { ...current, ...patch } as Settings;
        set({ settings: merged, error: null });
        await getStorageAdapter().set(STORAGE_KEYS.settings, merged);
        await setAccessibilityPrefs(merged.accessibility_profile);
        mirrorDefaultModel(merged);
        return;
      }
      if (error instanceof ApiError && error.status === 409 && error.code === "SETTINGS_VERSION_CONFLICT") {
        // Adopt the server record (if the backend attached one) so the next
        // attempt starts from the true version instead of ping-ponging 409s.
        const serverRecord = error.body.server_record as Settings | undefined;
        if (serverRecord && typeof serverRecord.version === "number") {
          set({ settings: serverRecord });
          await getStorageAdapter().set(STORAGE_KEYS.settings, serverRecord);
        }
      }
      throw error;
    } finally {
      set({ isLoading: false });
    }
  },
  clear: async () => {
    set({ settings: null, error: null });
    await getStorageAdapter().remove(STORAGE_KEYS.settings);
  },

  applyServerSettings: async (settings) => {
    set({ settings, error: null });
    await getStorageAdapter().set(STORAGE_KEYS.settings, settings);
    // FE-09: the pull delivered a BE-confirmed accessibility profile — mirror.
    await setAccessibilityPrefs(settings.accessibility_profile);
    mirrorDefaultModel(settings);
  },
}));

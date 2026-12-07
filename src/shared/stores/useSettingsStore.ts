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

/** Thrown when a protected write happens without a session (Auth Gate). */
export class AuthRequiredError extends Error {
  constructor(operation: string) {
    super(`Đăng nhập để ${operation}.`);
    this.name = "AuthRequiredError";
  }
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
    if (cached && !get().settings) set({ settings: cached });

    set({ isLoading: true });
    try {
      const settings = await api<Settings>("/users/me/settings");
      set({ settings, error: null });
      await getStorageAdapter().set(STORAGE_KEYS.settings, settings);
      // FE-09: mirror the server's accessibility profile into the local-first
      // prefs store so content scripts pick it up without any session/BE.
      await setAccessibilityPrefs(settings.accessibility_profile);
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
      throw new AuthRequiredError("chỉnh sửa cài đặt");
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
    } catch (error) {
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
}));

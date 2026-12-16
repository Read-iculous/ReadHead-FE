/**
 * L3 worker-side settings sync.
 *
 *  - refreshSettingsCache: no identity → no request; success → cache;
 *    failure → last known cache kept; throttled variant spaces requests.
 * jsdom web adapters; the API is mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { apiMock } = vi.hoisted(() => ({
  apiMock: vi.fn<(path: string) => Promise<unknown>>(),
}));

vi.mock("@/shared/services/apiClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/services/apiClient")>()),
  api: apiMock,
}));

import {
  refreshSettingsCache,
  refreshSettingsCacheThrottled,
  resetSettingsRefreshThrottle,
  SETTINGS_REFRESH_MIN_GAP_MS,
} from "@/extension/background/accountSync";
import { createAdapterIdentityStore, setIdentityStore } from "@/shared/services/identity";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";

async function signIn(userId: string): Promise<void> {
  await getStorageAdapter().set(STORAGE_KEYS.auth, { userId });
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setIdentityStore(createAdapterIdentityStore());
  apiMock.mockReset();
  resetSettingsRefreshThrottle();
});

afterEach(() => {
  localStorage.clear();
});

describe("refreshSettingsCache", () => {
  it("issues no request without an identity", async () => {
    await expect(refreshSettingsCache()).resolves.toBe(false);
    expect(apiMock).not.toHaveBeenCalled();
  });

  it("writes the server settings into the shared cache", async () => {
    await signIn("user-a");
    apiMock.mockResolvedValue({ id: "s", proactive_enabled: false });
    await expect(refreshSettingsCache()).resolves.toBe(true);
    expect(apiMock).toHaveBeenCalledWith("/users/me/settings");
    await expect(getStorageAdapter().get(STORAGE_KEYS.settings)).resolves.toEqual({
      id: "s",
      proactive_enabled: false,
    });
  });

  it("keeps the last known settings when the request fails", async () => {
    await signIn("user-a");
    await getStorageAdapter().set(STORAGE_KEYS.settings, { id: "old" });
    apiMock.mockRejectedValue(new Error("offline"));
    await expect(refreshSettingsCache()).resolves.toBe(false);
    await expect(getStorageAdapter().get(STORAGE_KEYS.settings)).resolves.toEqual({ id: "old" });
  });

  it("the throttled variant refreshes at most once per gap", async () => {
    await signIn("user-a");
    apiMock.mockResolvedValue({ id: "s" });
    await expect(refreshSettingsCacheThrottled(1_000)).resolves.toBe(true);
    await expect(refreshSettingsCacheThrottled(2_000)).resolves.toBe(false);
    await expect(
      refreshSettingsCacheThrottled(1_000 + SETTINGS_REFRESH_MIN_GAP_MS),
    ).resolves.toBe(true);
    expect(apiMock).toHaveBeenCalledTimes(2);
  });
});

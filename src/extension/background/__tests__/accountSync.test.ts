/**
 * L8/L3 worker-side account & settings sync.
 *
 *  - signOutExtension: identity + refresh token gone, per-user data purged,
 *    pages told to reset memory only (storageDone), content scripts relayed;
 *  - adoptHandoffIdentity: same account → no-op; first account → adopted;
 *    another account → user A's data purged, the NEW refresh token kept;
 *  - refreshSettingsCache: no identity → no request; success → cache;
 *    failure → last known cache kept; throttled variant spaces requests.
 * jsdom web adapters; the message bus and the API are mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { apiMock, sendMessageMock, sendToTabMock } = vi.hoisted(() => ({
  apiMock: vi.fn<(path: string) => Promise<unknown>>(),
  sendMessageMock: vi.fn(async (_message: unknown) => undefined),
  sendToTabMock: vi.fn(async (_tabId: number, _message: unknown) => undefined),
}));

vi.mock("@/shared/services/apiClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/services/apiClient")>()),
  api: apiMock,
}));

vi.mock("@/extension/background/messageBus", () => ({
  sendMessage: sendMessageMock,
  sendToTab: sendToTabMock,
  registerMessageBus: vi.fn(),
  onExtensionMessage: vi.fn(() => () => undefined),
}));

import {
  adoptHandoffIdentity,
  refreshSettingsCache,
  refreshSettingsCacheThrottled,
  resetSettingsRefreshThrottle,
  SETTINGS_REFRESH_MIN_GAP_MS,
  signOutExtension,
} from "@/extension/background/accountSync";
import { createAdapterIdentityStore, setIdentityStore } from "@/shared/services/identity";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { getAccessToken, purgeSession, setHandoffTokens } from "@/shared/services/extensionTokenStore";

const tabsQuery = vi.fn(async () => [{ id: 7 }, { id: 9 }]);

async function signIn(userId: string): Promise<void> {
  await getStorageAdapter().set(STORAGE_KEYS.auth, { userId });
}

function purgeBroadcasts(): unknown[] {
  return sendMessageMock.mock.calls
    .map(([message]) => message)
    .filter((message) => (message as { type?: string }).type === "ACTION_PURGE_SESSION");
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal("chrome", { tabs: { query: tabsQuery } });
  setIdentityStore(createAdapterIdentityStore());
  purgeSession();
  apiMock.mockReset();
  sendMessageMock.mockClear();
  sendToTabMock.mockClear();
  tabsQuery.mockClear();
  resetSettingsRefreshThrottle();
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("signOutExtension", () => {
  it("drops identity + tokens, purges user data and makes every surface follow", async () => {
    await signIn("user-a");
    setHandoffTokens("access-a", "refresh-a", 900);
    await getStorageAdapter().set(`${"readhead.chat."}rs-1`, { turns: [] });
    await getStorageAdapter().set(STORAGE_KEYS.settings, { id: "s" });

    await signOutExtension("password-reset");

    const storage = getStorageAdapter();
    await expect(storage.get(STORAGE_KEYS.auth)).resolves.toBeNull();
    await expect(storage.get(STORAGE_KEYS.extensionRefresh)).resolves.toBeNull();
    await expect(storage.get("readhead.chat.rs-1")).resolves.toBeNull();
    await expect(storage.get(STORAGE_KEYS.settings)).resolves.toBeNull();
    expect(getAccessToken()).toBeNull();
    expect(purgeBroadcasts()).toEqual([
      { type: "ACTION_PURGE_SESSION", reason: "password-reset", storageDone: true },
    ]);
    expect(sendToTabMock.mock.calls.map(([tabId]) => tabId)).toEqual([7, 9]);
  });
});

describe("adoptHandoffIdentity", () => {
  it("is a no-op for the account already signed in", async () => {
    await signIn("user-a");
    await getStorageAdapter().set("readhead.chat.rs-1", { turns: [] });

    await expect(adoptHandoffIdentity("user-a")).resolves.toBe("same");
    await expect(getStorageAdapter().get("readhead.chat.rs-1")).resolves.not.toBeNull();
    expect(purgeBroadcasts()).toHaveLength(0);
  });

  it("adopts the first account without purging", async () => {
    apiMock.mockResolvedValue({ id: "s" });
    await expect(adoptHandoffIdentity("user-b")).resolves.toBe("adopted");
    await expect(getStorageAdapter().get(STORAGE_KEYS.auth)).resolves.toMatchObject({
      userId: "user-b",
    });
    expect(purgeBroadcasts()).toHaveLength(0);
  });

  it("switching accounts purges user A's data but keeps user B's handed-off session", async () => {
    await getStorageAdapter().set(STORAGE_KEYS.auth, {
      userId: "user-a",
      apiOrigin: "https://custom.example",
    });
    await getStorageAdapter().set("readhead.chat.rs-a", { turns: [] });
    await getStorageAdapter().set(STORAGE_KEYS.activeModel, { provider: "openai" });
    // The handoff for user B stored B's pair just before adoption.
    setHandoffTokens("access-b", "refresh-b", 900);
    apiMock.mockResolvedValue({ id: "settings-b" });

    await expect(adoptHandoffIdentity("user-b")).resolves.toBe("switched");

    const storage = getStorageAdapter();
    await expect(storage.get("readhead.chat.rs-a")).resolves.toBeNull();
    await expect(storage.get(STORAGE_KEYS.activeModel)).resolves.toBeNull();
    await expect(storage.get(STORAGE_KEYS.extensionRefresh)).resolves.toBe("refresh-b");
    expect(getAccessToken()).toBe("access-b");
    await expect(storage.get(STORAGE_KEYS.auth)).resolves.toEqual({
      userId: "user-b",
      apiOrigin: "https://custom.example",
    });
    expect(purgeBroadcasts()).toHaveLength(1);
  });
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

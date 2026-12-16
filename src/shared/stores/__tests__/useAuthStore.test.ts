/**
 * useAuthStore complementary tests (FE-23) — covers the store actions the
 * main stores suite does not reach: refreshUser, setIdentity/setUser,
 * logout (with FE-17 purge broadcast), and the imperative helpers
 * (isSignedIn, setApiOriginOverride, resolvedApiOrigin).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiMock, purgeMock } = vi.hoisted(() => ({
  apiMock: vi.fn<() => Promise<unknown>>(),
  purgeMock: vi.fn<() => Promise<void>>(),
}));

vi.mock("@/shared/services/apiClient", () => ({ api: apiMock }));
vi.mock("@/shared/services/sessionPurgeService", () => ({ purgeSessionEverywhere: purgeMock }));

import {
  useAuthStore,
  isSignedIn,
  setApiOriginOverride,
  resolvedApiOrigin,
  watchIdentityChanges,
} from "@/shared/stores/useAuthStore";
import { getAccessToken, setHandoffTokens } from "@/shared/services/extensionTokenStore";
import { STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { IDENTITY_KEY } from "@/shared/services/identity";

const IDENTITY = { userId: "profile-123" };

beforeEach(() => {
  apiMock.mockReset();
  purgeMock.mockReset();
  localStorage.removeItem(IDENTITY_KEY);
  useAuthStore.setState({ identity: null, user: null, isAuthenticated: false, isLoading: false });
});

describe("useAuthStore — remaining actions", () => {
  it("bootstrap hydrates the identity from persistent storage", async () => {
    localStorage.setItem(IDENTITY_KEY, JSON.stringify(IDENTITY));
    await useAuthStore.getState().bootstrap();
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(useAuthStore.getState().identity?.userId).toBe("profile-123");
  });

  it("refreshUser re-fetches /users/me only when authenticated", async () => {
    const me = { id: "profile-123", full_name: "Chủ ReadHead", role: "user" };
    apiMock.mockResolvedValue(me);

    await useAuthStore.getState().refreshUser(); // anon → no call
    expect(apiMock).not.toHaveBeenCalled();

    useAuthStore.setState({ identity: IDENTITY, isAuthenticated: true });
    await useAuthStore.getState().refreshUser();
    expect(apiMock).toHaveBeenCalledWith("/users/me");
    expect(useAuthStore.getState().user).toEqual(me);
  });

  it("connectProfile POSTs /profiles, persists identity and lands authed", async () => {
    apiMock.mockResolvedValue({ id: "profile-123", full_name: "Chủ ReadHead", role: "user" });
    await useAuthStore.getState().connectProfile("Chủ ReadHead");
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(useAuthStore.getState().isLoading).toBe(false);
    expect(JSON.parse(localStorage.getItem(IDENTITY_KEY) ?? "{}").userId).toBe("profile-123");
  });

  it("logout clears identity + user and broadcasts the FE-17 purge", async () => {
    useAuthStore.setState({ identity: IDENTITY, user: { id: "x" } as never, isAuthenticated: true });
    purgeMock.mockResolvedValue(undefined);
    await useAuthStore.getState().logout();
    expect(localStorage.getItem(IDENTITY_KEY)).toBeNull();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(purgeMock).toHaveBeenCalledWith("logout");
  });

  it("logout also drops the extension token session (L8, local sign-out)", async () => {
    useAuthStore.setState({ identity: IDENTITY, isAuthenticated: true });
    purgeMock.mockResolvedValue(undefined);
    setHandoffTokens("ext-access", "ext-refresh", 900);
    await useAuthStore.getState().logout();
    expect(getAccessToken()).toBeNull();
    await vi.waitFor(() => expect(localStorage.getItem(STORAGE_KEYS.extensionRefresh)).toBeNull());
    expect(apiMock).not.toHaveBeenCalled(); // no server revoke — the portal shares the session
  });

  it("imperative helpers read/write through the same identity store", async () => {
    await useAuthStore.getState().setIdentity({ ...IDENTITY }); // persists
    expect(await isSignedIn()).toBe(true);
    expect(resolvedApiOrigin()).not.toBe("http://localhost:9000");
    await setApiOriginOverride("http://localhost:9000");
    expect(resolvedApiOrigin()).toBe("http://localhost:9000");
    await setApiOriginOverride(null); // keeps the identity, drops the override
    expect(await isSignedIn()).toBe(true);
    expect(resolvedApiOrigin()).not.toBe("http://localhost:9000");
  });
});

describe("watchIdentityChanges (L8)", () => {
  type Listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;
  let listeners: Listener[];

  beforeEach(() => {
    listeners = [];
    vi.stubGlobal("chrome", {
      storage: {
        onChanged: {
          addListener: (listener: Listener) => listeners.push(listener),
          removeListener: (listener: Listener) => {
            listeners = listeners.filter((candidate) => candidate !== listener);
          },
        },
      },
    });
  });

  function emit(newValue: unknown, area = "local"): void {
    for (const listener of listeners) {
      listener({ [STORAGE_KEYS.auth]: { newValue } }, area);
    }
  }

  it("signs the surface out when another context removed the identity", () => {
    useAuthStore.setState({ identity: IDENTITY, user: { id: "x" } as never, isAuthenticated: true });
    const stop = watchIdentityChanges();
    emit(undefined);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().identity).toBeNull();
    expect(useAuthStore.getState().user).toBeNull();
    stop();
    vi.unstubAllGlobals();
  });

  it("follows an account switch and re-fetches the profile", async () => {
    useAuthStore.setState({ identity: IDENTITY, user: { id: "x" } as never, isAuthenticated: true });
    apiMock.mockResolvedValue({ id: "user-b" });
    const stop = watchIdentityChanges();
    emit({ userId: "user-b" });
    expect(useAuthStore.getState().identity?.userId).toBe("user-b");
    await vi.waitFor(() => expect(useAuthStore.getState().user).toEqual({ id: "user-b" }));
    stop();
    vi.unstubAllGlobals();
  });

  it("ignores other storage areas, the same identity, and stops on unsubscribe", () => {
    useAuthStore.setState({ identity: IDENTITY, isAuthenticated: true });
    const stop = watchIdentityChanges();
    emit(undefined, "session");
    emit({ ...IDENTITY });
    expect(useAuthStore.getState().identity).toEqual(IDENTITY);
    expect(apiMock).not.toHaveBeenCalled();
    stop();
    emit(undefined);
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    vi.unstubAllGlobals();
  });
});

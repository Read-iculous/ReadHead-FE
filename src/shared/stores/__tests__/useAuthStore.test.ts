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

import { useAuthStore, isSignedIn, setApiOriginOverride, resolvedApiOrigin } from "@/shared/stores/useAuthStore";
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

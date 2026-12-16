/**
 * Authentication/session store (FE-05) — X-User-ID mode (owner decision
 * 2026-12-05, still current): there is no JWT. `isAuthenticated` means a
 * persistent `X-User-ID` identity exists and is hydrated from the FE-05
 * storage adapter (`readhead_auth`), which the extension bootstrap swaps to
 * `chrome.storage.local`.
 *
 * Auth Gate contract (no guest mode): every protected surface checks
 * `useAuthStore((s) => s.isAuthenticated)` and renders a sign-in prompt
 * instead of issuing calls when false.
 */
import { create } from "zustand";
import type { User } from "@/shared/types/auth";
import { api } from "@/shared/services/apiClient";
import { purgeSession as purgeTokenSession } from "@/shared/services/extensionTokenStore";
import { STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { purgeSessionEverywhere } from "@/shared/services/sessionPurgeService";
import {
  currentIdentity,
  getIdentityStore,
  resolveApiOrigin,
  type Identity,
} from "@/shared/services/identity";

export interface AuthState {
  identity: Identity | null;
  user: User | null;
  isAuthenticated: boolean;
  /** True only during in-flight profile connect (button spinners). */
  isLoading: boolean;
  /**
   * Instant boot hydration from persistent storage — no network. The user
   * profile itself arrives via `refreshUser()` (server state, TanStack-able).
   */
  bootstrap: () => Promise<void>;
  /**
   * `POST /profiles` (development onboarding) → persists identity + user.
   * `apiOrigin` (optional) targets a custom shared server entered during
   * FE-25 onboarding — it becomes the persisted identity's origin override.
   */
  connectProfile: (fullName: string, profileId?: string, apiOrigin?: string) => Promise<void>;
  /** Re-fetch `GET /users/me` for the connected identity. */
  refreshUser: () => Promise<void>;
  setIdentity: (identity: Identity | null) => Promise<void>;
  setUser: (user: User | null) => void;
  /** Purges the persisted identity and resets state (401 / user action). */
  logout: () => Promise<void>;
}

export const useAuthStore = create<AuthState>()((set, get) => ({
  identity: null,
  user: null,
  isAuthenticated: false,
  isLoading: false,

  bootstrap: async () => {
    const identity = await getIdentityStore().read();
    set({ identity, isAuthenticated: identity !== null });
  },

  connectProfile: async (fullName, profileId, apiOrigin) => {
    set({ isLoading: true });
    try {
      const user = await api<User>("/profiles", {
        method: "POST",
        public: true,
        json: profileId ? { full_name: fullName, profile_id: profileId } : { full_name: fullName },
        apiOrigin,
      });
      const identity: Identity = {
        userId: user.id,
        apiOrigin: apiOrigin ?? get().identity?.apiOrigin,
      };
      await getIdentityStore().write(identity);
      set({ identity, user, isAuthenticated: true });
    } finally {
      set({ isLoading: false });
    }
  },

  refreshUser: async () => {
    if (!get().isAuthenticated) return;
    const user = await api<User>("/users/me");
    set({ user });
  },

  setIdentity: async (identity) => {
    if (identity) await getIdentityStore().write(identity);
    else await getIdentityStore().clear();
    set({ identity, isAuthenticated: identity !== null });
  },

  setUser: (user) => set({ user }),

  logout: async () => {
    await getIdentityStore().clear();
    // L8: the extension's session secret goes too (local sign-out only —
    // the server session is shared with the portal and stays alive there).
    purgeTokenSession();
    set({ identity: null, user: null, isAuthenticated: false });
    // FE-17: full local purge + broadcast — user B must never see user A's
    // drafts, cached articles or conversations (FR-ACC-04). Identity is
    // already cleared above; the purge handles everything else.
    await purgeSessionEverywhere("logout");
  },
}));

/**
 * L8: follow identity changes made by ANOTHER context — the worker signing
 * the extension out (portal logout / password change / account deletion /
 * "Đăng xuất" pressed in another surface) or switching accounts after a
 * handoff. Without this, an open panel kept rendering the signed-in
 * workspace from its in-memory state. Returns an unsubscribe function.
 */
export function watchIdentityChanges(): () => void {
  if (typeof chrome === "undefined" || !chrome.storage?.onChanged) return () => undefined;
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string): void => {
    if (area !== "local" || !changes[STORAGE_KEYS.auth]) return;
    const next = changes[STORAGE_KEYS.auth].newValue as Identity | undefined;
    const current = useAuthStore.getState().identity;
    if (!next || typeof next.userId !== "string" || next.userId.length === 0) {
      if (current) useAuthStore.setState({ identity: null, user: null, isAuthenticated: false });
      return;
    }
    if (current?.userId === next.userId && current.apiOrigin === next.apiOrigin) return;
    const switched = current !== null && current.userId !== next.userId;
    useAuthStore.setState({
      identity: next,
      isAuthenticated: true,
      ...(switched || !current ? { user: null } : {}),
    });
    void useAuthStore.getState().refreshUser().catch(() => undefined);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/** Imperative read for non-React code (apiClient catch paths, bootstraps). */
export async function isSignedIn(): Promise<boolean> {
  return (await currentIdentity()) !== null;
}

/** Origin override setter used by the multi-backend profile UI. */
export async function setApiOriginOverride(origin: string | null): Promise<void> {
  const { identity, setIdentity } = useAuthStore.getState();
  const next: Identity | null = identity
    ? { userId: identity.userId, apiOrigin: origin ?? undefined }
    : null;
  await setIdentity(next);
}

/** Resolved backend origin for the current identity (override > default). */
export function resolvedApiOrigin(): string {
  return resolveApiOrigin(useAuthStore.getState().identity);
}

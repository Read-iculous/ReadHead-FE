/**
 * Web auth store (FE-20, ui/web-dashboard.md §6) — zustand.
 *
 * `status: "booting" | "authed" | "anon"` — protected routes render a SPLASH
 * while booting and never flash the login form mid-restore. `user.role` is
 * sourced EXCLUSIVELY from `GET /users/me` (RequireAdmin trusts nothing else).
 */
import { create } from "zustand";
import { ApiError, purgeInflightRequests } from "@/shared/services/apiClient";
import {
  fetchCurrentUser,
  hasRefreshToken,
  loginTokens,
  logout as tokenLogout,
  purgeTokens,
  refreshAccessToken,
  setTokens,
} from "./tokenStore";
import type { User } from "@/shared/types/auth";

export type WebAuthStatus = "booting" | "authed" | "anon";

interface WebAuthState {
  status: WebAuthStatus;
  user: User | null;
  /** Boot once per load (bfcache pageshow can force a re-boot). */
  boot: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Refresh user after profile mutations (email change → is_verified flip). */
  refreshUser: () => Promise<void>;
  /** OAuth success path (§2.6/FE-37) — fills tokens, then resolves the user. */
  adoptOAuthSession: (access: string, refresh: string) => Promise<void>;
  /** 403 FORBIDDEN_RESOURCE mid-session → role revoked (FE-20 RequireAdmin). */
  demoteToUser: () => void;
  /** Suspended / session ended anywhere: purge + /login (§6). */
  forceSignOut: () => void;
}

export const useWebAuthStore = create<WebAuthState>((set, get) => ({
  status: "booting",
  user: null,

  async boot() {
    if (!hasRefreshToken()) {
      set({ status: "anon", user: null });
      return;
    }
    try {
      const access = await refreshAccessToken();
      const user = await fetchCurrentUser(access);
      set({ status: "authed", user });
    } catch (error) {
      // F03-C6 (validation 06): a reload issued WHILE the boot refresh is in
      // flight aborts the fetch (ERR_ABORTED) — that is NOT a dead session.
      // Purging here would destroy a valid refresh token and silently drop
      // the user to /login on the next load. The unloading document needs no
      // state; the next document re-boots and re-reads the token.
      if (error instanceof DOMException && error.name === "AbortError") return;
      // expired/invalid refresh — the session is over, never a half state
      purgeTokens();
      set({ status: "anon", user: null });
    }
  },

  async login(email, password) {
    const expiresIn = await loginTokens(email, password);
    void expiresIn;
    const user = await fetchCurrentUser();
    set({ status: "authed", user });
  },

  async adoptOAuthSession(access, refresh) {
    setTokens(access, refresh);
    const user = await fetchCurrentUser(access);
    set({ status: "authed", user });
  },

  async logout() {
    await tokenLogout();
    set({ status: "anon", user: null });
  },

  async refreshUser() {
    if (get().status !== "authed") return;
    try {
      const user = await fetchCurrentUser();
      set({ user });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) get().forceSignOut();
    }
  },

  demoteToUser() {
    const user = get().user;
    if (!user) return;
    set({ user: { ...user, role: "user" } });
  },

  forceSignOut() {
    // F05-C6 (validation 06): the web portal must abort every in-flight API
    // call the moment the session ends — FE-17's purge registry exists exactly
    // for this ("no writes into cleared stores"). The extension surface
    // already does it through sessionPurgeService.purgeLocalSessionData.
    purgeInflightRequests();
    purgeTokens();
    set({ status: "anon", user: null });
  },
}));

/** OAuth success path (FE-37 popup handshake) fills tokens directly. */
export function adoptOAuthTokens(access: string, refresh: string): void {
  setTokens(access, refresh);
}

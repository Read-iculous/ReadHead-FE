/**
 * Web auth store (FE-20, ui/web-dashboard.md §6) — zustand.
 *
 * `status: "booting" | "authed" | "anon" | "bootFailed"` — protected routes
 * render a SPLASH while booting and never flash the login form mid-restore.
 * `bootFailed` = the boot refresh failed for a NON-auth reason (network down,
 * 5xx) — the refresh token is KEPT and the guard shows a retryable error
 * instead of silently destroying the session (validation 08, BUG #8).
 * `user.role` is sourced EXCLUSIVELY from `GET /users/me` (RequireAdmin
 * trusts nothing else).
 */
import { create } from "zustand";
import { ApiError, isSessionEndedError, purgeInflightRequests } from "@/shared/services/apiClient";
import {
  clearInMemorySession,
  fetchCurrentUser,
  hasRefreshToken,
  loginTokens,
  logout as tokenLogout,
  purgeTokens,
  refreshAccessToken,
  SessionChangedError,
  setTokens,
} from "./tokenStore";
import type { User } from "@/shared/types/auth";
import { notifyExtensionLogout } from "./extensionHandoff";

export type WebAuthStatus = "booting" | "authed" | "anon" | "bootFailed";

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
  /** F07-C3: another tab replaced the browser session with a different account. */
  sessionChanged: () => void;
}

export const useWebAuthStore = create<WebAuthState>((set, get) => ({
  status: "booting",
  user: null,

  async boot() {
    if (!hasRefreshToken()) {
      set({ status: "anon", user: null });
      return;
    }
    // A re-boot (bfcache pageshow, boot-failure retry) must go through the
    // splash again — never leave a stale bootFailed/authed frame visible.
    set({ status: "booting", user: null });
    try {
      const access = await refreshAccessToken();
      const user = await fetchCurrentUser(access);
      set({ status: "authed", user });
    } catch (error) {
      // F07-C3 (validation 10): the shared refresh token now belongs to a
      // DIFFERENT session (another tab logged into another account) — do NOT
      // adopt it and do NOT purge it (that would kill the other tab's live
      // session). Drop this tab's memory view + flag the notice on /login.
      if (error instanceof SessionChangedError) {
        get().sessionChanged();
        return;
      }
      // F03-C6 (validation 06): a reload issued WHILE the boot refresh is in
      // flight aborts the fetch (ERR_ABORTED) — that is NOT a dead session.
      // Purging here would destroy a valid refresh token and silently drop
      // the user to /login on the next load. The unloading document needs no
      // state; the next document re-boots and re-reads the token.
      if (error instanceof DOMException && error.name === "AbortError") return;
      // BUG #8 (validation 08): only a DEFINITIVE auth rejection ends the
      // session. A network failure (TypeError) or a 5xx/0 response says
      // nothing about the refresh token's validity — purging here turned an
      // offline reload into a silent sign-out. Keep the token and surface a
      // retryable boot error instead; only 400/401 prove the session is dead.
      const definitive = error instanceof ApiError && (error.status === 400 || error.status === 401);
      if (!definitive) {
        set({ status: "bootFailed", user: null });
        return;
      }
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
    const userId = get().user?.id ?? null;
    await tokenLogout();
    set({ status: "anon", user: null });
    // L8: the extension shares this server session — sign it out too.
    void notifyExtensionLogout(userId, "logout");
  },

  /**
   * F02-C6 (validation 10): invoked on visibilitychange — an idle tab re-syncs
   * its session the moment the user actually LOOKS at it, so a suspended or
   * revoked account cleans itself up with zero background polling. Also
   * self-heals an access token that expired while the tab was hidden (BE
   * returns TOKEN_EXPIRED, which is NOT a session-end code): one silent
   * refresh then retry. A transient refresh failure (429 / offline) never
   * signs out (F03: no abrupt logouts); only a definitive 400/401 does.
   */
  async refreshUser() {
    if (get().status !== "authed") return;
    try {
      const user = await fetchCurrentUser();
      set({ user });
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) return;
      if (isSessionEndedError(error)) return; // hook already force-signed-out (main.tsx)
      try {
        const access = await refreshAccessToken();
        set({ user: await fetchCurrentUser(access) });
      } catch (refreshError) {
        if (refreshError instanceof SessionChangedError) get().sessionChanged();
        else if (
          refreshError instanceof ApiError &&
          (refreshError.status === 400 || refreshError.status === 401)
        ) {
          get().forceSignOut();
        }
        // transient (429 / 503 / offline): keep the session — a later tick retries
      }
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

  /**
   * F07-C3 (validation 10): the shared refresh token was replaced by ANOTHER
   * tab logging into a different account. This tab must NOT silently adopt
   * that identity: drop only its own memory + sid binding (the stored refresh
   * token belongs to the new session — purging it would kill the other tab),
   * flag the one-shot "session changed" notice on /login, land as anon.
   */
  sessionChanged() {
    clearInMemorySession();
    try {
      sessionStorage.setItem("readhead_web_session_changed", "1");
    } catch {
      // private mode — the sign-out still happens, only the notice is lost
    }
    set({ status: "anon", user: null });
  },
}));

/** OAuth success path (FE-37 popup handshake) fills tokens directly. */
export function adoptOAuthTokens(access: string, refresh: string): void {
  setTokens(access, refresh);
}

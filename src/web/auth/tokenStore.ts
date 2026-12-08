/**
 * Web portal JWT token store (FE-20, ui/web-dashboard.md §2.2/§6).
 *
 * - Access token: IN-MEMORY ONLY — never persisted, never logged.
 * - Refresh token: localStorage `readhead_web_refresh` (survives reload for
 *   the §6 silent boot; logout/purge removes it).
 * - `POST /auth/refresh` ROTATES the refresh token (write back on success).
 *
 * The extension keeps its X-User-ID identity; the portal is a separate JWT
 * client (backend-contract auth endpoints). Two clients, one user (§2.6).
 */
import { api, apiEnvelope } from "@/shared/services/apiClient";
import type { User } from "@/shared/types/auth";

const REFRESH_KEY = "readhead_web_refresh";

export interface TokenPairResponse {
  access_token: string;
  refresh_token: string;
  token_type: "bearer";
  expires_in: number;
}

let accessToken: string | null = null;
/**
 * Single-flight refresh guard: React StrictMode (dev) double-invokes the
 * boot effect, and a full page load can otherwise produce two concurrent
 * `POST /auth/refresh` calls with the SAME refresh token. The first rotates
 * it, the second fails as reuse → its catch purges the session that the
 * first call had just restored (observed live: every full page load bounced
 * an authed user back to /login). All callers share one in-flight promise.
 */
let refreshInFlight: Promise<string> | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setTokens(access: string, refresh: string): void {
  accessToken = access;
  try {
    localStorage.setItem(REFRESH_KEY, refresh);
  } catch {
    // storage unavailable — session lives until the tab closes
  }
}

export function getRefreshToken(): string | null {
  try {
    return localStorage.getItem(REFRESH_KEY);
  } catch {
    return null;
  }
}

export function purgeTokens(): void {
  accessToken = null;
  try {
    localStorage.removeItem(REFRESH_KEY);
  } catch {
    // ignore
  }
}

export function hasRefreshToken(): boolean {
  return getRefreshToken() !== null;
}

/** `POST /auth/login` — fills the token store; returns the access expiry (s). */
export async function loginTokens(email: string, password: string): Promise<number> {
  const data = await api<TokenPairResponse>("/auth/login", {
    method: "POST",
    public: true,
    json: { email, password },
  });
  setTokens(data.access_token, data.refresh_token);
  return data.expires_in;
}

/**
 * `POST /auth/refresh` — silent boot / bfcache re-check (§6). Returns the
 * fresh access token; throws on missing/expired refresh (caller → /login).
 * Single-flight: concurrent callers share one request so the rotating
 * refresh token is never used twice.
 */
export function refreshAccessToken(): Promise<string> {
  if (!refreshInFlight) {
    const refresh = getRefreshToken();
    if (!refresh) return Promise.reject(new Error("no-refresh-token"));
    refreshInFlight = api<TokenPairResponse>("/auth/refresh", {
      method: "POST",
      public: true,
      json: { refresh_token: refresh },
    })
      .then((data) => {
        setTokens(data.access_token, data.refresh_token); // rotated refresh
        return data.access_token;
      })
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

/** `GET /users/me` with the Bearer access token — fills role into the guard. */
export async function fetchCurrentUser(accessTokenValue?: string): Promise<User> {
  const token = accessTokenValue ?? accessToken;
  if (!token) throw new Error("no-access-token");
  return api<User>("/users/me", { bearer: token });
}

/** `POST /auth/logout` — best-effort revoke; local tokens purged regardless. */
export async function logout(): Promise<void> {
  const refresh = getRefreshToken();
  purgeTokens();
  if (refresh) {
    try {
      await apiEnvelope("/auth/logout", { method: "POST", public: true, json: { refresh_token: refresh } });
    } catch {
      // server-side revoke is best-effort; the local session is gone
    }
  }
}

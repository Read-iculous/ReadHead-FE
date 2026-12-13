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
import { api, apiEnvelope, ApiError } from "@/shared/services/apiClient";
import type { User } from "@/shared/types/auth";

const REFRESH_KEY = "readhead_web_refresh";
/**
 * F07-C3 (validation 10): per-tab session binding. sessionStorage is NOT
 * shared between tabs (unlike localStorage) — it holds the `sid` claim of the
 * session THIS tab authenticated with, so the tab can detect that another tab
 * replaced the shared refresh token with a DIFFERENT account's session.
 */
const SID_KEY = "readhead_web_sid";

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
  // Conscious adoption (login / OAuth): (re)bind this tab to the token's
  // session id — a tab logging into a different account is expected here.
  const sid = decodeJwtPayload(access)?.sid;
  if (typeof sid === "string" && sid !== "") {
    try {
      sessionStorage.setItem(SID_KEY, sid);
    } catch {
      // private mode — the sid guard degrades to the pre-F07-C3 behavior
    }
  }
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
    sessionStorage.removeItem(SID_KEY);
  } catch {
    // ignore
  }
}

/**
 * F07-C3: clear THIS TAB's in-memory view WITHOUT touching the localStorage
 * refresh token. When another tab logs into a different account, the stored
 * refresh token belongs to THAT session — purging it would kill the other
 * tab's live session. This tab drops only its own memory + sid binding and
 * heads to /login (a later load simply boots into the new session).
 */
export function clearInMemorySession(): void {
  accessToken = null;
  try {
    sessionStorage.removeItem(SID_KEY);
  } catch {
    // ignore
  }
}

/** F07-C3: the refresh response belongs to a DIFFERENT session than this tab's. */
export class SessionChangedError extends Error {
  constructor() {
    super("session-changed");
    this.name = "SessionChangedError";
  }
}

/** Minimal JWT payload reader — BE-signed tokens carry a `sid` claim (security.py). */
function decodeJwtPayload(jwt: string): { sid?: string } | null {
  try {
    const part = jwt.split(".")[1];
    if (!part) return null;
    const base64 = part.replaceAll("-", "+").replaceAll("_", "/");
    const json = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
    const value: unknown = JSON.parse(json);
    return value && typeof value === "object" ? (value as { sid?: string }) : null;
  } catch {
    return null;
  }
}

/**
 * F07-C3 (validation 10): guard against the SILENT session takeover. Tabs
 * share the localStorage refresh token, so once another tab logs into a
 * different account, this tab's next silent refresh would adopt THAT
 * account's identity without any notice. Comparing the fresh token's `sid`
 * claim against the binding this tab authenticated with turns the takeover
 * into an explicit sign-out + "session changed" notice. Rotation within the
 * SAME session keeps `sid` (grace replay), so normal rotation never trips.
 */
function assertSameSession(access: string): void {
  const sid = decodeJwtPayload(access)?.sid;
  if (typeof sid !== "string" || sid === "") return; // undecodable — never brick the boot
  let stored: string | null; // assigned in try / catch returns — no initializer needed
  try {
    stored = sessionStorage.getItem(SID_KEY);
  } catch {
    return; // private mode — no binding possible, no guard
  }
  if (stored !== null && stored !== sid) throw new SessionChangedError();
  try {
    sessionStorage.setItem(SID_KEY, sid);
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
        assertSameSession(data.access_token); // F07-C3 — may throw BEFORE adopting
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

/**
 * `POST /auth/logout` — best-effort revoke; local tokens purged regardless.
 * BUG #19 (validation 10): the endpoint requires the Bearer access token
 * (BE routers/auth.py) — the old call sent only the refresh token in the
 * body, so the server-side revoke 401'd and the catch swallowed it: the
 * session (access + refresh) stayed ALIVE server-side after every portal
 * logout. An access token expired by idle time is rotated once so the
 * revoke can still go through with a fresh Bearer; transient failures
 * (offline, 429) stay best-effort — the local session is gone regardless.
 */
export async function logout(): Promise<void> {
  const refresh = getRefreshToken();
  if (!refresh) {
    purgeTokens();
    return;
  }
  const revoke = (bearer: string | null) =>
    apiEnvelope("/auth/logout", {
      method: "POST",
      public: true,
      bearer: bearer ?? undefined,
      json: { refresh_token: refresh },
    });
  try {
    await revoke(accessToken);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      try {
        await revoke(await refreshAccessToken()); // idle-expired access → rotate once → retry
      } catch {
        // best-effort — the local session is gone either way (finally below)
      }
    }
  } finally {
    purgeTokens();
  }
}

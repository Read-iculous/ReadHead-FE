/**
 * Extension JWT session store (FE-37, Spec v2 §2.6 + extension-surfaces §5).
 *
 * The extension is a JWT client SEPARATE from the X-User-ID identity (ADR-01
 * dual delivery): the web portal hands tokens over after a successful
 * sign-in, and from that point the refresh lifecycle belongs to the
 * extension (`POST /auth/refresh`, single-flight). Two clients, one user —
 * the handoff SHARES the portal's session id, so a web logout intentionally
 * ends the extension session too (owner decision 2026-12-11, F07-C6 verdict
 * B; probe proved refresh → 401 right after web logout). Reconnect = sign in
 * on the portal again.
 *
 * - Access token: IN-MEMORY ONLY — never persisted, never logged.
 * - Refresh token: persisted via the storage adapter, i.e.
 *   `chrome.storage.local` in the extension (key `readhead_ext_refresh`).
 * - `POST /auth/refresh` ROTATES the refresh token (write back on success).
 * - Idempotent: applying the same handoff twice converges to the same
 *   verified session (Spec v2 scenario "handoff lặp").
 *
 * SECURITY: token values are never passed to console/loggers. Tests assert
 * this (any `console.*` call whose arguments contain a token fails).
 */
import { api, ApiError } from "./apiClient";
import { getStorageAdapter, STORAGE_KEYS } from "./storageAdapter";
import type { User } from "@/shared/types/auth";

/** Wire payload of the `READHEAD_TOKEN_HANDOFF` external message (§2.6). */
export interface TokenHandoffPayload {
  type: "READHEAD_TOKEN_HANDOFF";
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

let accessToken: string | null = null;
/** Epoch ms when the in-memory access token expires (handoff `expires_in`). */
let accessExpiresAt = 0;
/**
 * Single-flight refresh guard — the rotating refresh token must never be
 * used twice (same failure mode the web portal hit; see web tokenStore).
 */
let refreshInFlight: Promise<string> | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

/** True while the in-memory access token exists and has not expired. */
export function hasUsableAccessToken(): boolean {
  return accessToken !== null && Date.now() < accessExpiresAt;
}

/**
 * Store a handed-off token pair. Idempotent: re-applying the same (or a
 * fresher) handoff simply overwrites — converging to the same session.
 */
export function setHandoffTokens(
  accessTokenValue: string,
  refreshToken: string,
  expiresIn: number,
): void {
  accessToken = accessTokenValue;
  accessExpiresAt = Date.now() + Math.max(1, Math.floor(expiresIn)) * 1000;
  void getStorageAdapter().set(STORAGE_KEYS.extensionRefresh, refreshToken);
}

export async function getRefreshToken(): Promise<string | null> {
  try {
    return await getStorageAdapter().get<string>(STORAGE_KEYS.extensionRefresh);
  } catch {
    return null;
  }
}

/** True when a refresh token is persisted (a handoff happened at some point). */
export async function hasSession(): Promise<boolean> {
  return (await getRefreshToken()) !== null;
}

export function purgeSession(): void {
  accessToken = null;
  accessExpiresAt = 0;
  refreshInFlight = null;
  void getStorageAdapter()
    .remove(STORAGE_KEYS.extensionRefresh)
    .catch(() => undefined);
}

/** `GET /users/me` with the Bearer access token (§5 verify step). */
export async function verifySession(accessTokenValue?: string): Promise<User> {
  const token = accessTokenValue ?? accessToken;
  if (!token) throw new Error("no-access-token");
  return api<User>("/users/me", { bearer: token });
}

/**
 * `POST /auth/refresh` — single-flight; rotates + persists the refresh
 * token, refreshes the in-memory access token. Throws when there is no
 * persisted refresh (the session is gone — caller decides the UX).
 */
export function refreshAccessToken(): Promise<string> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      const refresh = await getRefreshToken();
      if (!refresh) throw new Error("no-refresh-token");
      const data = await api<{
        access_token: string;
        refresh_token: string;
        expires_in: number;
      }>("/auth/refresh", {
        method: "POST",
        public: true,
        json: { refresh_token: refresh },
      });
      setHandoffTokens(data.access_token, data.refresh_token, data.expires_in);
      return data.access_token;
    })().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

/**
 * Full handoff application (§2.6): store the pair, then VERIFY via
 * `GET /users/me` before the session is considered valid. Idempotent —
 * duplicate handoffs (portal retry, user re-click) resolve to the same
 * verified user. An AUTH rejection (401/403) means the handed-off tokens
 * are unusable → purge so the wizard never advances on a dead session; a
 * network failure KEEPS the tokens (the refresh lifecycle can recover them
 * once the backend is reachable again).
 */
export async function applyHandoff(payload: TokenHandoffPayload): Promise<User> {
  if (!payload || payload.type !== "READHEAD_TOKEN_HANDOFF") {
    throw new Error("invalid-handoff-payload");
  }
  if (
    typeof payload.access_token !== "string" ||
    payload.access_token.length === 0 ||
    typeof payload.refresh_token !== "string" ||
    payload.refresh_token.length === 0
  ) {
    throw new Error("invalid-handoff-payload");
  }
  const expiresIn =
    typeof payload.expires_in === "number" && Number.isFinite(payload.expires_in) && payload.expires_in > 0
      ? payload.expires_in
      : 3600;
  setHandoffTokens(payload.access_token, payload.refresh_token, expiresIn);
  try {
    return await verifySession(payload.access_token);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      purgeSession();
    }
    throw error;
  }
}

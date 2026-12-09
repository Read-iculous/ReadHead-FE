/**
 * Typed API client (FE-03) — fetch-based, X-User-ID only (no JWT lifecycle;
 * see the LEGACY AUTH BODY annotation in development/tasks.md FE-03 and the
 * banner in extension-backend-contract.md).
 *
 * Contract parity (extension-backend-contract.md):
 *  - prefix `/api/v1` appended exactly once, origin from VITE_API_BASE_URL
 *  - success envelope `{ data, message }` is unwrapped by `api<T>()`
 *  - 204 → no JSON parse; raw-JSON routes use `apiRaw<T>()`
 *  - errors normalize to `ApiError` with `code`/`field`/`Retry-After`/`X-Request-ID`
 *  - session-ending codes (§12) clear the local identity immediately
 *  - unknown codes / non-JSON bodies degrade to a generic safe error — never crash
 */
import type { ApiErrorBody, ApiResult, ApiResponse } from "@/shared/types/api";
import { API_ORIGIN, tunnelHeaders } from "./config";
import { reportApiError } from "./errorTelemetry";
import { currentIdentity, getIdentityStore, resolveApiOrigin, type Identity } from "./identity";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field: string | null;
  readonly body: ApiErrorBody;
  readonly retryAfter?: number;
  readonly requestId?: string;

  constructor(status: number, body: ApiErrorBody, retryAfter?: number, requestId?: string) {
    super(body.detail);
    this.name = "ApiError";
    this.status = status;
    this.code = body.code;
    this.field = body.field ?? null;
    this.body = body;
    this.retryAfter = retryAfter;
    this.requestId = requestId;
  }
}

export async function responseError(response: Response): Promise<ApiError> {
  const value: unknown = await response.json().catch(() => null);
  const body =
    value &&
    typeof value === "object" &&
    "code" in value &&
    typeof (value as ApiErrorBody).code === "string" &&
    "detail" in value &&
    typeof (value as ApiErrorBody).detail === "string"
      ? (value as ApiErrorBody)
      : { code: "NETWORK_RESPONSE_ERROR", detail: "Không đọc được phản hồi từ máy chủ." };
  const retry = response.headers.get("Retry-After");
  return new ApiError(
    response.status,
    body,
    retry !== null && !Number.isNaN(Number(retry)) ? Number(retry) : undefined,
    response.headers.get("X-Request-ID") || undefined,
  );
}

/** §12: these terminal codes end the session — clear identity, no refresh loop. */
export const SESSION_END_CODES = new Set([
  "UNAUTHORIZED",
  "TOKEN_INVALID",
  "REFRESH_TOKEN_EXPIRED",
  "REFRESH_TOKEN_REVOKED",
  "USER_SUSPENDED",
]);

export function isSessionEndedError(error: unknown): error is ApiError {
  return error instanceof ApiError && SESSION_END_CODES.has(error.code);
}

/**
 * FE-17 session purge: an in-flight fetch registry backed by a master
 * AbortController. `purgeInflightRequests()` aborts EVERY active api()
 * call at once (logout handover must not leave a doomed request writing
 * into cleared stores). Each new request gets a fresh controller signal.
 */
let purgeController = new AbortController();

export function purgeInflightRequests(): void {
  purgeController.abort();
  purgeController = new AbortController();
}

function purgeSignal(): AbortSignal {
  return purgeController.signal;
}

export function isRetryable(error: unknown): error is ApiError & { retryAfter?: number } {
  if (!(error instanceof ApiError)) return false;
  return (
    error.status === 429 ||
    (error.status === 503 && error.code !== "REFRESH_TEMPORARILY_UNAVAILABLE") ||
    error.status === 504 ||
    error.code === "SERVICE_DEGRADED"
  );
}

export interface ApiRequestOptions extends Omit<RequestInit, "body"> {
  /** JSON-serializable body; sets Content-Type: application/json. */
  json?: unknown;
  /** Public endpoint: no X-User-ID required (health, /profiles creation). */
  public?: boolean;
  /** Backend origin override (per-profile multi-backend setup). */
  apiOrigin?: string;
  /** Query params; values are URL-encoded, undefined/null entries are skipped. */
  query?: Record<string, string | number | boolean | undefined | null>;
  /**
   * Bearer JWT access token (Web Portal, backend-contract auth). When set the
   * X-User-ID identity lookup is skipped and `Authorization: Bearer` is sent —
   * the extension keeps its X-User-ID path unchanged (ADR-01 dual delivery).
   */
  bearer?: string;
}

function buildUrl(origin: string, path: string, query?: ApiRequestOptions["query"]): string {
  const url = new URL(`${origin}/api/v1${path}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

async function request(
  path: string,
  options: ApiRequestOptions = {},
): Promise<{ response: Response; identity: Identity | null }> {
  const { json, public: isPublic, apiOrigin, query, bearer, ...init } = options;

  const identity = bearer || isPublic ? null : await currentIdentity();
  if (!isPublic && !identity && !bearer) {
    throw new ApiError(401, {
      code: "UNAUTHORIZED",
      detail: "Tạo hoặc kết nối hồ sơ để bắt đầu.",
    });
  }

  const origin = apiOrigin
    ? new URL(apiOrigin).origin
    : identity
      ? resolveApiOrigin(identity)
      : API_ORIGIN;

  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (json !== undefined) headers.set("Content-Type", "application/json");
  if (bearer) headers.set("Authorization", `Bearer ${bearer}`);
  else if (identity) headers.set("X-User-ID", identity.userId);
  for (const [key, value] of Object.entries(tunnelHeaders(origin))) headers.set(key, value);

  let response: Response;
  try {
    // FE-17: bind the master purge signal so a session purge aborts every
    // in-flight call. Caller-supplied signals combine with it (Chrome ≥116).
    const callerSignal = init.signal;
    const signal =
      typeof AbortSignal.any === "function"
        ? AbortSignal.any([callerSignal, purgeSignal()].filter(Boolean) as AbortSignal[])
        : (callerSignal ?? purgeSignal());
    response = await fetch(buildUrl(origin, path, query), {
      ...init,
      signal,
      headers,
      body: json === undefined ? undefined : JSON.stringify(json),
      credentials: "omit",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    // Network drop / offline: single safe error, no retry storm here (§12).
    // FE-31: record the failure as NETWORK_ERROR + the route pattern (the
    // reporter's build-time kill switch / Privacy gate decide no-op).
    reportApiError(error, path);
    throw new Error("Không kết nối được backend. Kiểm tra mạng và địa chỉ API.", { cause: error });
  }

  if (!response.ok) {
    const error = await responseError(response);
    // FE-31: failed API call with its canonical code + route (no body, no
    // query — anonymity rules; the kill switch gates the recording).
    reportApiError(error, path);
    if (identity && isSessionEndedError(error)) {
      // Session ended server-side: purge local identity so later requests fail
      // fast instead of acting as a stale profile (§12, no refresh exists here).
      // Static import — a dynamic import here let Vite's preload helper into
      // the MV3 service-worker graph, whose error handler references `window`
      // and crashed the worker with "window is not defined" (real-E2E bug,
      // 2026-12-09). `identity.ts` imports only config + storageAdapter, so
      // there is no import cycle.
      await getIdentityStore().clear();
    }
    throw error;
  }

  return { response, identity };
}

/**
 * Typed request returning the unwrapped `data` payload.
 * 204 responses yield `undefined` (caller's generic decides optionality).
 */
export async function api<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const { response } = await request(path, options);
  if (response.status === 204) return undefined as T;
  const envelope = (await response.json()) as ApiResponse<T>;
  return envelope.data;
}

/**
 * Like `api<T>()` but keeps the full envelope — use when the route's `message`
 * carries meaning (verify-email neutral success, policy-skip 200 `data: null`).
 */
export async function apiEnvelope<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<ApiResult<T>> {
  const { response } = await request(path, options);
  if (response.status === 204) {
    return { status: response.status, data: null, message: null };
  }
  const value: unknown = await response.json();
  const envelope =
    value && typeof value === "object" && "data" in value
      ? (value as ApiResponse<T>)
      : { data: value as T, message: null };
  return { status: response.status, data: envelope.data, message: envelope.message ?? null };
}

/** Raw JSON routes (`GET /health`, `GET /health/live`) — no envelope, no auth. */
export async function apiRaw<T>(path: string, apiOrigin?: string): Promise<T> {
  const { response } = await request(path, { public: true, apiOrigin });
  return (await response.json()) as T;
}

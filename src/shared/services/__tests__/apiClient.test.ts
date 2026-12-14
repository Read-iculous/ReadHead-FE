import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  api,
  apiEnvelope,
  apiRaw,
  isRetryable,
  isSessionEndedError,
} from "@/shared/services/apiClient";
import {
  createLocalStorageIdentityStore,
  getIdentityStore,
  setIdentityStore,
} from "@/shared/services/identity";

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

const okEnvelope = (data: unknown, message: string | null = null) =>
  jsonResponse(200, { data, message });

let localStorageBackup: Storage | undefined;

beforeEach(() => {
  localStorageBackup = window.localStorage;
  setIdentityStore(createLocalStorageIdentityStore(window.localStorage));
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
  if (localStorageBackup) setIdentityStore(createLocalStorageIdentityStore(localStorageBackup));
});

async function setUserId(userId: string | null): Promise<void> {
  const store = getIdentityStore();
  if (userId) await store.write({ userId });
  else await store.clear();
}

describe("apiClient — request wiring (FE-03)", () => {
  it("sends X-User-ID from the identity store and unwraps the envelope", async () => {
    await setUserId("11111111-1111-4111-8111-111111111111");
    const fetchMock = vi.fn().mockResolvedValue(okEnvelope({ id: "u-1" }));
    vi.stubGlobal("fetch", fetchMock);

    const data = await api<{ id: string }>("/users/me");

    expect(data).toEqual({ id: "u-1" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://localhost:8000/api/v1/users/me");
    expect(new Headers(init.headers).get("X-User-ID")).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
  });

  it("fails fast with 401 UNAUTHORIZED when no identity exists", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(api("/users/me")).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
      code: "UNAUTHORIZED",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("public requests skip the identity header", async () => {
    const fetchMock = vi.fn().mockResolvedValue(okEnvelope({ id: "new-user" }));
    vi.stubGlobal("fetch", fetchMock);

    const data = await api<{ id: string }>("/profiles", {
      method: "POST",
      public: true,
      json: { full_name: "Owner" },
    });

    expect(data).toEqual({ id: "new-user" });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = new Headers(init.headers);
    expect(headers.get("X-User-ID")).toBeNull();
    expect(headers.get("Content-Type")).toBe("application/json");
  });

  it("serializes query params and skips null/undefined entries", async () => {
    await setUserId("u");
    const fetchMock = vi.fn().mockResolvedValue(
      okEnvelope({
        items: [],
        total: 0,
        page: 1,
        page_size: 20,
        total_pages: 0,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await api("/conversations", { query: { page: 2, page_size: 20, search: undefined, domain: null } });

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/api/v1/conversations?page=2&page_size=20");
  });

  it("treats 204 as no-content and never parses JSON", async () => {
    await setUserId("u");
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(api("/reading/highlights/nono", { method: "DELETE" })).resolves.toBeUndefined();
  });

  it("keeps the full envelope via apiEnvelope (neutral message routes)", async () => {
    await setUserId("u");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(okEnvelope(null, "Nếu email tồn tại, hướng dẫn đã được gửi.")),
    );

    const result = await apiEnvelope<null>("/auth/forgot-password", {
      method: "POST",
      public: true,
      json: { email: "a@b.c" },
    });

    expect(result).toEqual({
      status: 200,
      data: null,
      message: "Nếu email tồn tại, hướng dẫn đã được gửi.",
    });
  });

  it("returns raw JSON for health routes without envelope assumptions", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse(200, { status: "ok", components: {} })),
    );

    const health = await apiRaw<{ status: string }>("/health");
    expect(health.status).toBe("ok");
  });

  it("adds the ngrok browser-warning header only for ngrok hosts", async () => {
    await setUserId("u");
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(okEnvelope(null)));
    vi.stubGlobal("fetch", fetchMock);

    await api("/users/me", { apiOrigin: "https://demo.ngrok-free.app" });
    await api("/users/me", { apiOrigin: "http://localhost:8000" });

    const [ngrokCall, localCall] = fetchMock.mock.calls as [string, RequestInit][];
    expect(new Headers(ngrokCall[1].headers).get("ngrok-skip-browser-warning")).toBe("true");
    expect(new Headers(localCall[1].headers).get("ngrok-skip-browser-warning")).toBeNull();
  });
});

describe("apiClient — error mapping (contract §12)", () => {
  it("normalizes structured error bodies with code/field/Retry-After/X-Request-ID", async () => {
    await setUserId("u");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(
          409,
          { detail: "Settings changed elsewhere", code: "SETTINGS_VERSION_CONFLICT", field: null, server_record: {} },
          { "Retry-After": "2", "X-Request-ID": "req-42" },
        ),
      ),
    );

    const error = await api("/users/me/settings", { method: "PATCH", json: { version: 1 } }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(409);
    expect(apiError.code).toBe("SETTINGS_VERSION_CONFLICT");
    expect(apiError.retryAfter).toBe(2);
    expect(apiError.requestId).toBe("req-42");
    expect(apiError.body).toHaveProperty("server_record");
  });

  it("degrades non-JSON / malformed error bodies to a generic safe error", async () => {
    await setUserId("u");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("<html>gateway timeout</html>", { status: 504, headers: { "Content-Type": "text/html" } }),
      ),
    );

    const error = await api("/ai/check-sensitive", { method: "POST", json: {} }).catch(
      (e: unknown) => e,
    );
    expect((error as ApiError).code).toBe("NETWORK_RESPONSE_ERROR");
  });

  it("wraps network drops into one safe connection error (no retry storm)", async () => {
    await setUserId("u");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));

    await expect(api("/conversations")).rejects.toThrow("Không kết nối được backend");
  });

  it.each([
    ["USER_SUSPENDED", 401],
    ["REFRESH_TOKEN_REVOKED", 401],
    ["REFRESH_TOKEN_EXPIRED", 401],
    ["TOKEN_INVALID", 401],
    ["UNAUTHORIZED", 401],
  ])("clears the local identity on session-ending %s", async (code, status) => {
    await setUserId("u");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse(status, { detail: "Phiên kết thúc", code, field: null })),
    );
    const clearSpy = vi.spyOn(getIdentityStore(), "clear");

    await expect(api("/users/me")).rejects.toMatchObject({ code });

    expect(clearSpy).toHaveBeenCalledTimes(1);
    await expect(getIdentityStore().read()).resolves.toBeNull();
  });

  it("does NOT clear identity on ordinary business errors", async () => {
    await setUserId("u");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(400, { detail: "Chạm nội dung nhạy cảm", code: "SENSITIVE_DATA_DETECTED", field: null }),
      ),
    );
    const clearSpy = vi.spyOn(getIdentityStore(), "clear");

    await expect(api("/ai/check-sensitive", { method: "POST", json: { text: "x" } })).rejects.toMatchObject({
      code: "SENSITIVE_DATA_DETECTED",
    });

    expect(clearSpy).not.toHaveBeenCalled();
    await expect(getIdentityStore().read()).resolves.toEqual({ userId: "u" });
  });

  it("classifies retryable transport errors for callers", () => {
    const rate = new ApiError(429, { detail: "Rate limit", code: "RATE_LIMIT_EXCEEDED", field: null }, 5);
    const degraded = new ApiError(503, { detail: "Redis lock", code: "SERVICE_DEGRADED", field: null });
    const refreshDown = new ApiError(503, {
      detail: "Refresh unavailable",
      code: "REFRESH_TEMPORARILY_UNAVAILABLE",
      field: null,
    });
    const validation = new ApiError(422, { detail: "Bad input", code: "VALIDATION_ERROR", field: "email" });

    expect(isRetryable(rate)).toBe(true);
    expect(isRetryable(degraded)).toBe(true);
    expect(isRetryable(refreshDown)).toBe(false); // legacy-refresh code: no client retry
    expect(isRetryable(validation)).toBe(false);
    expect(isSessionEndedError(rate)).toBe(false);
    expect(isSessionEndedError(new ApiError(401, { detail: "x", code: "USER_SUSPENDED", field: null }))).toBe(true);
  });
});

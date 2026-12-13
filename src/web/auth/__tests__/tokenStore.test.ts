/**
 * Regression test (found in live UI testing): concurrent refresh calls must
 * share ONE /auth/refresh request. StrictMode double-invokes the boot
 * effect; two parallel refreshes rotate the refresh token twice — the loser
 * 401s and its catch purged the session the winner had just restored
 * (every full page load bounced an authed user back to /login).
 *
 * Extended (validation 10): F07-C3 sid session guard + BUG #19 logout Bearer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { apiMock, apiEnvelopeMock } = vi.hoisted(() => ({
  apiMock: vi.fn<() => Promise<unknown>>(),
  apiEnvelopeMock: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("@/shared/services/apiClient", async () => {
  // Same class identity the tokenStore imports — `instanceof` in the retry
  // path must match the instances the tests reject with.
  class ApiError extends Error {
    status: number;
    code: string;
    constructor(status: number, body: { code: string; detail: string }) {
      super(body.detail);
      this.name = "ApiError";
      this.status = status;
      this.code = body.code;
    }
  }
  return { api: apiMock, apiEnvelope: apiEnvelopeMock, ApiError };
});

import { ApiError } from "@/shared/services/apiClient";
import {
  logout,
  purgeTokens,
  refreshAccessToken,
  SessionChangedError,
  setTokens,
} from "@/web/auth/tokenStore";

let refreshCounter = 0;

/** Minimal BE-shaped JWT (header.payload.signature) carrying a `sid` claim. */
function fakeJwt(sid: string): string {
  const payload = btoa(JSON.stringify({ sid, exp: 4_102_444_800 }))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  return `eyJhbGciOiJIUzI1NiJ9.${payload}.sig`;
}

beforeEach(() => {
  apiMock.mockReset();
  apiEnvelopeMock.mockReset();
  refreshCounter = 0;
  purgeTokens();
  localStorage.removeItem("readhead_web_refresh");
  setTokens("seed-access", "seed-refresh");
  apiMock.mockImplementation(() => {
    refreshCounter += 1;
    return Promise.resolve({
      access_token: `access-${refreshCounter}`,
      refresh_token: `refresh-${refreshCounter}`,
      token_type: "bearer",
      expires_in: 900,
    });
  });
});

afterEach(() => {
  purgeTokens();
  localStorage.removeItem("readhead_web_refresh");
});

describe("refreshAccessToken single-flight", () => {
  it("issues exactly ONE /auth/refresh for N concurrent callers", async () => {
    const [a, b, c] = await Promise.all([refreshAccessToken(), refreshAccessToken(), refreshAccessToken()]);
    expect(refreshCounter).toBe(1);
    expect(a).toBe("access-1");
    expect(b).toBe("access-1");
    expect(c).toBe("access-1");
    // The rotated pair is stored.
    expect(localStorage.getItem("readhead_web_refresh")).toBe("refresh-1");
  });

  it("starts a NEW request after the previous one settled", async () => {
    await refreshAccessToken();
    await refreshAccessToken();
    expect(refreshCounter).toBe(2);
  });

  it("rejects with no-refresh-token when storage is empty and sends nothing", async () => {
    purgeTokens();
    await expect(refreshAccessToken()).rejects.toThrow("no-refresh-token");
    expect(refreshCounter).toBe(0);
  });
});

describe("sid session guard (F07-C3)", () => {
  it("binds the sid on conscious adoption and adopts same-session rotation", async () => {
    setTokens(fakeJwt("sid-A"), "seed-refresh");
    expect(sessionStorage.getItem("readhead_web_sid")).toBe("sid-A");
    apiMock.mockImplementation(() =>
      Promise.resolve({
        access_token: fakeJwt("sid-A"), // rotation keeps the session id (grace replay)
        refresh_token: "refresh-2",
        token_type: "bearer",
        expires_in: 900,
      }),
    );
    await expect(refreshAccessToken()).resolves.toBe(fakeJwt("sid-A"));
    expect(localStorage.getItem("readhead_web_refresh")).toBe("refresh-2");
    expect(sessionStorage.getItem("readhead_web_sid")).toBe("sid-A");
  });

  it("rejects with SessionChangedError and keeps the stored pair when another session took over", async () => {
    setTokens(fakeJwt("sid-A"), "seed-refresh");
    apiMock.mockImplementation(() =>
      Promise.resolve({
        access_token: fakeJwt("sid-B"), // another tab logged into account B
        refresh_token: "refresh-B",
        token_type: "bearer",
        expires_in: 900,
      }),
    );
    await expect(refreshAccessToken()).rejects.toBeInstanceOf(SessionChangedError);
    // The response pair was NOT adopted — it belongs to the other session,
    // and this tab's stored binding is intact for the sessionChanged flow.
    expect(localStorage.getItem("readhead_web_refresh")).toBe("seed-refresh");
    expect(sessionStorage.getItem("readhead_web_sid")).toBe("sid-A");
  });

  it("never bricks the boot on an undecodable token", async () => {
    setTokens("seed-access", "seed-refresh"); // not a JWT — no sid readable
    await expect(refreshAccessToken()).resolves.toBe("access-1");
    expect(sessionStorage.getItem("readhead_web_sid")).toBeNull();
  });
});

describe("logout revoke (BUG #19)", () => {
  it("sends the Bearer access token so the server-side revoke actually happens", async () => {
    setTokens("my-access", "my-refresh");
    apiEnvelopeMock.mockResolvedValue({ status: 204, data: null, message: null });
    await logout();
    expect(apiEnvelopeMock).toHaveBeenCalledWith(
      "/auth/logout",
      expect.objectContaining({ bearer: "my-access", public: true }),
    );
    // Local tokens are still purged.
    expect(localStorage.getItem("readhead_web_refresh")).toBeNull();
  });

  it("rotates once and retries the revoke when the access token has expired", async () => {
    setTokens("stale-access", "my-refresh");
    apiEnvelopeMock
      .mockRejectedValueOnce(new ApiError(401, { code: "UNAUTHORIZED", detail: "Session has ended" }))
      .mockResolvedValueOnce({ status: 204, data: null, message: null });
    apiMock.mockImplementation(() =>
      Promise.resolve({
        access_token: "fresh-access",
        refresh_token: "fresh-refresh",
        token_type: "bearer",
        expires_in: 900,
      }),
    );
    await logout();
    expect(apiEnvelopeMock).toHaveBeenCalledTimes(2);
    expect(apiEnvelopeMock).toHaveBeenNthCalledWith(
      2,
      "/auth/logout",
      expect.objectContaining({ bearer: "fresh-access" }),
    );
    expect(localStorage.getItem("readhead_web_refresh")).toBeNull();
  });

  it("purges local tokens even when the revoke fails transiently (best-effort)", async () => {
    setTokens("my-access", "my-refresh");
    apiEnvelopeMock.mockRejectedValue(new ApiError(503, { code: "SERVICE_DEGRADED", detail: "down" }));
    await logout();
    expect(apiEnvelopeMock).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("readhead_web_refresh")).toBeNull();
  });
});

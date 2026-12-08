/**
 * Regression test (found in live UI testing): concurrent refresh calls must
 * share ONE /auth/refresh request. StrictMode double-invokes the boot
 * effect; two parallel refreshes rotate the refresh token twice — the loser
 * 401s and its catch purged the session the winner had just restored
 * (every full page load bounced an authed user back to /login).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn<() => Promise<unknown>>() }));

vi.mock("@/shared/services/apiClient", () => ({
  api: apiMock,
  apiEnvelope: vi.fn(),
}));

import { purgeTokens, refreshAccessToken, setTokens } from "@/web/auth/tokenStore";

let refreshCounter = 0;

beforeEach(() => {
  apiMock.mockReset();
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
